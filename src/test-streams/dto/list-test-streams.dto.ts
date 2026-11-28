import { IsIn, IsOptional } from 'class-validator';
import {
  TEST_STREAM_FEATURES,
  TEST_STREAM_PROTOCOLS,
  type TestStreamFeature,
  type TestStreamProtocol,
} from '../test-streams.data';

export class ListTestStreamsQueryDto {
  @IsOptional()
  @IsIn([...TEST_STREAM_PROTOCOLS])
  protocol?: TestStreamProtocol;

  @IsOptional()
  @IsIn([...TEST_STREAM_FEATURES])
  feature?: TestStreamFeature;
}
