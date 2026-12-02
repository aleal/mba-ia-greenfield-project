import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_UPLOAD_PART_NUMBER } from '../videos.constants';

export class CompletedPartDto {
  /** Part number, as sent to storage (1–10000). */
  // Constant-based bound: not read by the swagger plugin, declared here.
  @ApiProperty({ maximum: MAX_UPLOAD_PART_NUMBER })
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_PART_NUMBER)
  partNumber: number;

  /** ETag returned by storage for the part's PUT. */
  @IsString()
  @IsNotEmpty()
  etag: string;
}

export class CompleteUploadDto {
  /**
   * Every uploaded part with its ETag. Required and validated even when the
   * upload was already assembled and the list is ignored (resumed complete).
   */
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts: CompletedPartDto[];
}
