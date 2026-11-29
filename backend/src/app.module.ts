import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { UsersModule } from './modules/users/users.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { VocabularyModule } from './modules/vocabulary/vocabulary.module.js';
import { ReviewModule } from './modules/review/review.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { QuizModule } from './modules/quiz/quiz.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { WritingModule } from './modules/writing/writing.module.js';
import { VideoModule } from './modules/video/video.module.js';
import { DictationModule } from './modules/dictation/dictation.module.js';
import { ShadowingModule } from './modules/shadowing/shadowing.module.js';
import { ReaderModule } from './modules/reader/reader.module.js';
import { VoiceModule } from './modules/voice/voice.module.js';
import { SpatialModule } from './modules/spatial/spatial.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>('MONGODB_URI'),
      }),
      inject: [ConfigService],
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const ttl = Number(configService.get<string>('THROTTLE_TTL_MS'));
        const limit = Number(configService.get<string>('THROTTLE_LIMIT'));
        return [
          {
            name: 'default',
            ttl: Number.isFinite(ttl) && ttl > 0 ? ttl : 86_400_000,
            limit: Number.isFinite(limit) && limit > 0 ? limit : 100,
          },
        ];
      },
    }),
    UsersModule,
    AuthModule,
    VocabularyModule,
    ReviewModule,
    AiModule,
    QuizModule,
    DashboardModule,
    ChatModule,
    WritingModule,
    VideoModule,
    DictationModule,
    ShadowingModule,
    ReaderModule,
    VoiceModule,
    SpatialModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
