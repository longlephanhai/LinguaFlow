import { NestFactory, Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { Logger, ValidationPipe } from '@nestjs/common';
import { TransformInterceptor } from './core/interceptors/transform.interceptor.js';
import { AllExceptionsFilter } from './core/filters/all-exceptions.filter.js';
import { buildCorsOptions } from './core/config/cors.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  app.useBodyParser('json', { limit: '5mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '5mb' });

  const configService = app.get(ConfigService);
  const corsOptions = buildCorsOptions(configService.get<string>('CORS_ORIGIN'));
  if (corsOptions) {
    app.enableCors(corsOptions);
  } else {
    if (configService.get<string>('NODE_ENV') === 'production') {
      Logger.warn(
        'CORS_ORIGIN is unset in production; falling back to permissive CORS.',
        'Bootstrap',
      );
    }
    app.enableCors();
  }

  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(new TransformInterceptor(reflector));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
