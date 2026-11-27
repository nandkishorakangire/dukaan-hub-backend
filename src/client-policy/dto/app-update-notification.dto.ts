import { IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/** Admin-triggered notice telling installed apps to move to a download source. */
export class AppUpdateNotificationDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;

  /** Must be one of the URLs already present in the client/store policy. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  downloadUrl?: string;

  @IsOptional()
  @IsArray()
  @IsIn(['android', 'ios', 'web'], { each: true })
  platforms?: string[];
}
