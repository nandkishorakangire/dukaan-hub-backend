import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';

@ApiTags('public-legal')
@Controller('public/legal')
export class PublicLegalController {
  constructor(private readonly config: ConfigService) {}

  @Public()
  @Get('privacy-policy')
  @ApiOperation({ summary: 'Public/embed privacy policy (no CORS)' })
  privacyPolicy() {
    return {
      type: 'privacy-policy',
      url: this.config.get<string>('legal.privacyPolicyUrl') || null,
      content: this.config.get<string>('legal.privacyPolicyContent') || null,
      updatedAt: this.config.get<string>('legal.privacyPolicyUpdatedAt') || null,
    };
  }

  @Public()
  @Get('terms')
  @ApiOperation({ summary: 'Public/embed terms of service (no CORS)' })
  terms() {
    return {
      type: 'terms',
      url: this.config.get<string>('legal.termsUrl') || null,
      content: this.config.get<string>('legal.termsContent') || null,
      updatedAt: this.config.get<string>('legal.termsUpdatedAt') || null,
    };
  }

  @Public()
  @Get('streaming-terms')
  @ApiOperation({ summary: 'Public/embed streaming terms of service (no CORS)' })
  streamingTerms() {
    return {
      type: 'streaming-terms',
      url: this.config.get<string>('legal.streamingTermsUrl') || null,
      content: this.config.get<string>('legal.streamingTermsContent') || null,
      updatedAt: this.config.get<string>('legal.streamingTermsUpdatedAt') || null,
    };
  }
}
