import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { UploadsService } from '../uploads/uploads.service';
import { ChatService } from './chat.service';
import { SendChatMessageDto } from './dto/send-chat-message.dto';

const CHAT_UPLOAD_LIMIT_BYTES = 20 * 1024 * 1024;

@ApiTags('chat')
@ApiBearerAuth()
@Controller('orders/:order_id/messages')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly uploads: UploadsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List order chat messages' })
  list(
    @Param('order_id', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.chat.list(orderId, user, query);
  }

  @Post()
  @ApiOperation({ summary: 'Send an order chat message (@dukaanhub or @seller marks it priority)' })
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        file: { type: 'string', format: 'binary' },
        attachment_name: { type: 'string' },
        attachment_kind: { type: 'string', enum: ['image', 'pdf'] },
        image_width: { type: 'number' },
        image_height: { type: 'number' },
        reply_to_id: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: CHAT_UPLOAD_LIMIT_BYTES } }))
  async send(
    @Param('order_id', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, any>,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const dto: SendChatMessageDto = {
      client_message_id: typeof body?.client_message_id === 'string' ? body.client_message_id : undefined,
      text: typeof body?.text === 'string' ? body.text : undefined,
      image: typeof body?.image === 'string' ? body.image : undefined,
      image_asset_id: typeof body?.image_asset_id === 'string' ? body.image_asset_id : undefined,
      image_width: body?.image_width !== undefined ? Number(body.image_width) : undefined,
      image_height: body?.image_height !== undefined ? Number(body.image_height) : undefined,
      attachment_url: typeof body?.attachment_url === 'string' ? body.attachment_url : undefined,
      attachment_asset_id: typeof body?.attachment_asset_id === 'string' ? body.attachment_asset_id : undefined,
      attachment_name: typeof body?.attachment_name === 'string' ? body.attachment_name : undefined,
      attachment_mime: typeof body?.attachment_mime === 'string' ? body.attachment_mime : undefined,
      attachment_size: body?.attachment_size !== undefined ? Number(body.attachment_size) : undefined,
      attachment_kind: body?.attachment_kind === 'pdf' || body?.attachment_kind === 'image' ? body.attachment_kind : undefined,
      reply_to_id: typeof body?.reply_to_id === 'string' ? body.reply_to_id : undefined,
    };

    if (file) {
      const uploaded = await this.uploads.save(file, { creatorId: user.id, visibility: 'public' });
      const mime = uploaded.mime_type ?? file.mimetype;
      const isPdf = mime === 'application/pdf' || dto.attachment_kind === 'pdf';
      const uploadedUrl = uploaded.url ?? undefined;
      dto.attachment_asset_id = (uploaded as any).id ?? dto.attachment_asset_id;
      dto.attachment_url = uploadedUrl;
      dto.attachment_name = dto.attachment_name ?? file.originalname ?? uploaded.original_name ?? undefined;
      dto.attachment_mime = mime;
      dto.attachment_size = typeof uploaded.size === 'number' ? uploaded.size : file.size;
      dto.attachment_kind = isPdf ? 'pdf' : 'image';
      if (!isPdf) {
        dto.image = uploadedUrl;
        dto.image_asset_id = (uploaded as any).id ?? dto.image_asset_id;
      }
    }

    if (!dto.text?.trim() && !file && !dto.image && !dto.image_asset_id && !dto.attachment_url && !dto.attachment_asset_id) {
      throw new BadRequestException('A message needs text or an attachment');
    }

    return this.chat.send(orderId, user, dto);
  }

  @Patch('read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark the other party messages as read' })
  read(
    @Param('order_id', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.chat.markRead(orderId, user);
  }
}
