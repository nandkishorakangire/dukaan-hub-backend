import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { ListTestStreamsQueryDto } from './dto/list-test-streams.dto';
import { TestStreamsService } from './test-streams.service';

@ApiTags('test-streams')
@Controller('test-streams')
export class TestStreamsController {
  constructor(private readonly catalog: TestStreamsService) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOperation({ summary: 'List HLS/DASH/MP4 player test streams for QA' })
  list(@Query() query: ListTestStreamsQueryDto) {
    return this.catalog.list(query);
  }

  @Public()
  @Get('resources')
  @Header('Cache-Control', 'public, max-age=3600')
  @ApiOperation({ summary: 'List upstream test-asset libraries' })
  resources() {
    return this.catalog.resources();
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get one test stream by id' })
  findOne(@Param('id') id: string) {
    return this.catalog.findOne(id);
  }
}
