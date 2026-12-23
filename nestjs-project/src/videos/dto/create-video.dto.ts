import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 ** 3;

// PostgreSQL rejects NUL and headers reject the other control characters
const NO_CONTROL_CHARACTERS = /^\P{Cc}*$/u;

export class CreateVideoDto {
  @ApiProperty({ example: 'Minhas férias', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/\S/, { message: 'title should not be blank' })
  @Matches(NO_CONTROL_CHARACTERS, {
    message: 'title must not contain control characters',
  })
  title: string;

  @ApiProperty({ example: 'ferias.mp4', maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(NO_CONTROL_CHARACTERS, {
    message: 'filename must not contain control characters',
  })
  filename: string;

  @ApiProperty({ example: 'video/mp4', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  @Matches(/^video\/[\w.+-]+$/, {
    message: 'content_type must be a video media type',
  })
  content_type: string;

  @ApiProperty({
    example: 734003200,
    minimum: 1,
    maximum: MAX_VIDEO_SIZE_BYTES,
    description: 'Exact file size in bytes (up to 10GiB)',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size_bytes: number;
}
