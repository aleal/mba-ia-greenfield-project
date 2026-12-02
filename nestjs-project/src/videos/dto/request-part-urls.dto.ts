import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Min,
} from 'class-validator';
import { MAX_PART_URLS_PER_REQUEST } from '../videos.constants';

export class RequestPartUrlsDto {
  /**
   * Part numbers to sign: 1 to 100 unique integers, each between 1 and the
   * video's `totalParts`.
   */
  // Constant-based bound: not read by the swagger plugin, declared here.
  @ApiProperty({ maxItems: MAX_PART_URLS_PER_REQUEST })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PART_URLS_PER_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  partNumbers: number[];
}
