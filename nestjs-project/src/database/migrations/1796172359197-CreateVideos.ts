import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateVideos1796172359197 implements MigrationInterface {
  name = 'CreateVideos1796172359197';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."videos_processing_status_enum" AS ENUM('draft', 'processing', 'ready', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "videos" ("id" uuid NOT NULL, "slug" character varying(11) NOT NULL, "channel_id" uuid NOT NULL, "title" character varying(100) NOT NULL, "processing_status" "public"."videos_processing_status_enum" NOT NULL DEFAULT 'draft', "processing_error_code" character varying, "processing_attempt" integer NOT NULL DEFAULT '0', "upload_id" character varying NOT NULL, "declared_size_bytes" bigint NOT NULL, "size_bytes" bigint, "original_key" character varying NOT NULL, "playback_key" character varying, "thumbnail_key" character varying, "duration_seconds" numeric(10,3), "width" integer, "height" integer, "video_codec" character varying, "audio_codec" character varying, "container_format" character varying, "bit_rate" bigint, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_5dbcc1ee100f853490582eccc71" UNIQUE ("slug"), CONSTRAINT "PK_e4c86c0cf95aff16e9fb8220f6b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "videos" ADD CONSTRAINT "FK_023a8e4f3f1a34ff3d8ca04a4cc" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "videos" DROP CONSTRAINT "FK_023a8e4f3f1a34ff3d8ca04a4cc"`,
    );
    await queryRunner.query(`DROP TABLE "videos"`);
    await queryRunner.query(
      `DROP TYPE "public"."videos_processing_status_enum"`,
    );
  }
}
