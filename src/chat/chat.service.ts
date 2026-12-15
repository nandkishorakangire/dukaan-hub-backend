import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChatSender, Prisma } from '@prisma/client';
import { paginate, PaginationQueryDto } from '../common/dto/pagination.dto';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { extractMentions, isPriorityMessage } from '../common/utils/mentions';
import { OrdersService } from '../orders/orders.service';
import { OrderWithRelations } from '../orders/order.include';
import { DbService } from '../db/db.service';
import { RealtimeService } from '../realtime/realtime.service';
import { UploadsService } from '../uploads/uploads.service';
import { SendChatMessageDto } from './dto/send-chat-message.dto';

const messageInclude = {
  sender_user: { select: { id: true, name: true, avatar_url: true } },
} satisfies Prisma.ChatMessageInclude;

@Injectable()
export class ChatService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
    private readonly realtime: RealtimeService,
    private readonly uploads: UploadsService,
  ) {}

  async list(orderId: string, user: AuthenticatedUser, query: PaginationQueryDto) {
    await this.orders.getById(orderId, user);

    const where: Prisma.ChatMessageWhereInput = { order_id: orderId };
    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('chatMessage', {
        where,
        include: messageInclude,
        orderBy: { created_at: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('chatMessage', { where }),
    ]);

    return paginate(data, total, query.page, query.limit);
  }

  async send(orderId: string, user: AuthenticatedUser, dto: SendChatMessageDto) {
    const order = await this.orders.findOrder(orderId);
    const sender = this.partyOf(order, user);
    if (!sender) throw new ForbiddenException('You do not have access to this chat');

    const clientMessageId = dto.client_message_id?.trim() || undefined;
    if (clientMessageId) {
      const existing = await this.db.findFirst('chatMessage', {
        where: { order_id: orderId, sender_id: user.id, client_message_id: clientMessageId } as any,
        include: messageInclude,
      });
      if (existing) return existing;
    }

    const text = dto.text?.trim() ?? '';
    const legacyImage = dto.image_asset_id
      ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id, user.id, user.role)
      : dto.image;

    let attachment: {
      url: string;
      name?: string | null;
      mime?: string | null;
      size?: number | null;
      kind?: 'image' | 'pdf' | null;
    } | null = null;

    const attachmentAssetId = dto.attachment_asset_id ?? dto.image_asset_id;
    if (attachmentAssetId) {
      const asset = await (this.uploads as any).getAssetForUser(attachmentAssetId, user.id, user.role);
      const url = asset.access_url ?? asset.url ?? (await this.uploads.resolvePublicAssetUrl(attachmentAssetId, user.id, user.role));
      const mime = asset.mime_type ?? dto.attachment_mime ?? null;
      const kind = mime === 'application/pdf' || dto.attachment_kind === 'pdf' ? 'pdf' : 'image';
      attachment = {
        url,
        name: asset.original_name ?? dto.attachment_name ?? null,
        mime,
        size: typeof asset.size === 'number' ? asset.size : dto.attachment_size ?? null,
        kind,
      };
    } else if (dto.attachment_url) {
      const mime = dto.attachment_mime ?? (dto.attachment_url.toLowerCase().endsWith('.pdf') ? 'application/pdf' : null);
      const kind = dto.attachment_kind ?? (mime === 'application/pdf' ? 'pdf' : 'image');
      attachment = {
        url: dto.attachment_url,
        name: dto.attachment_name ?? null,
        mime,
        size: dto.attachment_size ?? null,
        kind,
      };
    } else if (legacyImage) {
      attachment = {
        url: legacyImage,
        name: dto.attachment_name ?? null,
        mime: dto.attachment_mime ?? null,
        size: dto.attachment_size ?? null,
        kind: 'image',
      };
    }

    const image = attachment?.kind === 'image' ? attachment.url : legacyImage ?? null;
    if (!text && !attachment) {
      throw new BadRequestException('A message needs text or an attachment');
    }

    let replyTo: Prisma.InputJsonValue | undefined;
    if (dto.reply_to_id) {
      const original = await this.db.findFirst('chatMessage', {
        where: { id: dto.reply_to_id, order_id: orderId },
        select: { id: true, sender: true, text: true, image: true, attachment_name: true, attachment_kind: true } as any,
      });
      if (!original) throw new NotFoundException('The quoted message was not found');
      replyTo = {
        id: original.id,
        sender: original.sender,
        text:
          original.text ||
          (original.attachment_kind === 'pdf' ? (original.attachment_name || 'PDF') : original.image ? 'Photo' : ''),
      };
    }

    const mentions = extractMentions(text);
    const priority = isPriorityMessage(text, order.marketplace.name);

    let message;
    try {
      message = await this.db.create('chatMessage', {
        data: {
          order_id: orderId,
          sender_id: user.id,
          sender,
          client_message_id: clientMessageId ?? null,
          text,
          image,
          image_width: dto.image_width,
          image_height: dto.image_height,
          attachment_url: attachment?.url ?? null,
          attachment_name: attachment?.name ?? null,
          attachment_mime: attachment?.mime ?? null,
          attachment_size: attachment?.size ?? null,
          attachment_kind: attachment?.kind ?? null,
          reply_to: replyTo,
          mentions,
          priority,
        } as any,
        include: messageInclude,
      });
    } catch (error: any) {
      if (clientMessageId && error?.code === 'P2002') {
        const existing = await this.db.findFirst('chatMessage', {
          where: { order_id: orderId, sender_id: user.id, client_message_id: clientMessageId } as any,
          include: messageInclude,
        });
        if (existing) return existing;
      }
      throw error;
    }

    this.realtime.emitChatMessage(orderId, message);

    const recipientId = sender === ChatSender.buyer ? order.marketplace.owner_id : order.buyer_id;
    this.realtime.emitNotification(recipientId, {
      type: 'chat:message',
      order_id: orderId,
      priority,
      title: sender === ChatSender.buyer ? 'New message from buyer' : 'New message from seller',
      body: text.slice(0, 140) || (attachment?.kind === 'pdf' ? (attachment.name || 'PDF') : 'Photo'),
    });

    return message;
  }

  async markRead(orderId: string, user: AuthenticatedUser) {
    const order = await this.orders.findOrder(orderId);
    const sender = this.partyOf(order, user);
    if (!sender) throw new ForbiddenException('You do not have access to this chat');

    const result = await this.db.updateMany('chatMessage', {
      where: {
        order_id: orderId,
        sender: { not: sender },
        read_at: null,
      },
      data: { read_at: new Date() },
    });

    return { updated: result.count };
  }

  private partyOf(order: OrderWithRelations, user: AuthenticatedUser): ChatSender | null {
    if (order.buyer_id === user.id) return ChatSender.buyer;
    if (isAdmin(user) || order.marketplace.owner_id === user.id) return ChatSender.seller;
    return null;
  }
}
