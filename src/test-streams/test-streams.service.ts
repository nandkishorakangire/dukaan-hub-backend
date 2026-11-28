import { Injectable, NotFoundException } from '@nestjs/common';
import type { ListTestStreamsQueryDto } from './dto/list-test-streams.dto';
import {
  REFERENCE_ONLY_TEST_STREAMS,
  TEST_STREAMS,
  TEST_STREAM_RESOURCES,
  TEST_STREAM_VERIFIED_AT,
  type TestStream,
} from './test-streams.data';

@Injectable()
export class TestStreamsService {
  list(query: ListTestStreamsQueryDto = {}) {
    const streams = TEST_STREAMS.filter(
      (stream) =>
        (!query.protocol || stream.protocol === query.protocol) &&
        (!query.feature || stream.features.includes(query.feature)),
    );

    return {
      verifiedAt: TEST_STREAM_VERIFIED_AT,
      streams,
      referenceOnly: REFERENCE_ONLY_TEST_STREAMS,
      resources: TEST_STREAM_RESOURCES,
    };
  }

  resources() {
    return TEST_STREAM_RESOURCES;
  }

  findOne(id: string): TestStream {
    const stream = [...TEST_STREAMS, ...REFERENCE_ONLY_TEST_STREAMS].find(
      (entry) => entry.id === id,
    );
    if (!stream) {
      throw new NotFoundException(`Test stream "${id}" not found`);
    }
    return stream;
  }
}
