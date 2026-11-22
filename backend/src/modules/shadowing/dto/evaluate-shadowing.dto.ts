import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class EvaluateShadowingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  targetText!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  userTranscript?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5_000_000)
  userAudioBase64?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  videoId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  segmentIndex?: number;
}

