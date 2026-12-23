import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Lets the current job finish when the container is stopped
  app.enableShutdownHooks();
}
void bootstrap();
