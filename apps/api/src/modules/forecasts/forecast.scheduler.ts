import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ForecastTriggerType } from '@prisma/client';
import { CronJob } from 'cron';
import { ForecastsService } from './forecasts.service.js';

export const SCHEDULED_FORECAST_JOB_NAME = 'scheduled_forecast';

@Injectable()
export class ForecastScheduler implements OnModuleInit {
  private readonly logger = new Logger(ForecastScheduler.name);

  constructor(
    @Inject(ForecastsService) private readonly forecastsService: ForecastsService,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(SchedulerRegistry) private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  onModuleInit() {
    const enabled =
      (
        process.env.FORECAST_CRON_ENABLED ??
        this.configService.get<string>('FORECAST_CRON_ENABLED') ??
        'false'
      ).toLowerCase() === 'true';

    if (!enabled) {
      this.logger.log('Scheduled forecast cron is disabled (FORECAST_CRON_ENABLED != true)');
      return;
    }

    const cronExpr =
      process.env.FORECAST_CRON ??
      this.configService.get<string>('FORECAST_CRON') ??
      '0 2 * * *';

    const job = new CronJob(cronExpr, () => {
      void this.handleScheduledForecast().catch((err) => {
        this.logger.error('Scheduled forecast run failed', err);
      });
    });

    this.schedulerRegistry.addCronJob(SCHEDULED_FORECAST_JOB_NAME, job);
    job.start();
    this.logger.log(`Scheduled forecast cron registered (${cronExpr})`);
  }

  async handleScheduledForecast() {
    return this.forecastsService.runForecast({
      triggerType: ForecastTriggerType.scheduled,
      triggeredBy: null,
    });
  }
}
