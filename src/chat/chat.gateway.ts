import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Socket } from 'socket.io';
import { ROUTES } from '../common/constants/routes';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { ChatService } from './chat.service';
import { SendChatMessageDto } from './dto/send-chat-message.dto';

type SocketData = { user?: AuthenticatedUser };

type SendChatPayload = SendChatMessageDto & { order_id?: string };

@WebSocketGateway({
  path: ROUTES.realtimeSocketPath,
  cors: { origin: true, credentials: true },
  transports: ['websocket', 'polling'],
})
export class ChatGateway {
  private readonly logger = new Logger(ChatGateway.name);

  constructor(private readonly chat: ChatService) {}

  @SubscribeMessage('chat:send')
  async send(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SendChatPayload,
  ) {
    const user = (client.data as SocketData).user;
    if (!user) return { ok: false, error: 'Authentication required' };
    if (!body?.order_id || typeof body.order_id !== 'string') {
      return { ok: false, error: 'order_id is required' };
    }

    try {
      const dto: SendChatMessageDto = {
        client_message_id: typeof body.client_message_id === 'string' ? body.client_message_id : undefined,
        text: typeof body.text === 'string' ? body.text : undefined,
        image: typeof body.image === 'string' ? body.image : undefined,
        image_asset_id: typeof body.image_asset_id === 'string' ? body.image_asset_id : undefined,
        image_width: typeof body.image_width === 'number' ? body.image_width : undefined,
        image_height: typeof body.image_height === 'number' ? body.image_height : undefined,
        attachment_url: typeof body.attachment_url === 'string' ? body.attachment_url : undefined,
        attachment_asset_id: typeof body.attachment_asset_id === 'string' ? body.attachment_asset_id : undefined,
        attachment_name: typeof body.attachment_name === 'string' ? body.attachment_name : undefined,
        attachment_mime: typeof body.attachment_mime === 'string' ? body.attachment_mime : undefined,
        attachment_size: typeof body.attachment_size === 'number' ? body.attachment_size : undefined,
        attachment_kind: body.attachment_kind === 'image' || body.attachment_kind === 'pdf' ? body.attachment_kind : undefined,
        reply_to_id: typeof body.reply_to_id === 'string' ? body.reply_to_id : undefined,
      };
      const message = await this.chat.send(body.order_id, user, dto);
      return { ok: true, data: message };
    } catch (error: any) {
      const message = error?.message || 'Message could not be sent';
      this.logger.warn(`chat:send failed: ${message}`);
      return { ok: false, error: message, status: error?.status ?? error?.statusCode };
    }
  }

  @SubscribeMessage('chat:typing')
  async typing(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { order_id?: string; typing?: boolean },
  ) {
    const user = (client.data as SocketData).user;
    if (!user) return { ok: false, error: 'Authentication required' };
    if (!body?.order_id) return { ok: false, error: 'order_id is required' };
    if (!client.rooms.has(`order:${body.order_id}`)) {
      return { ok: false, error: 'Join order room first' };
    }

    client.to(`order:${body.order_id}`).emit('chat:typing', {
      order_id: body.order_id,
      typing: Boolean(body.typing),
      user_id: user.id,
    });
    return { ok: true };
  }
}
