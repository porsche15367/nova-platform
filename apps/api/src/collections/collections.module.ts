import { Module } from '@nestjs/common';
import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';
import { CollectionReminders } from './reminders.service';

/** Follows what clients pay developers. It reads the sales module's deals and plans; sales never depends on it. */
@Module({ controllers: [CollectionsController], providers: [CollectionsService, CollectionReminders], exports: [CollectionReminders] })
export class CollectionsModule {}

/** The reminders alone, for the worker process. */
@Module({ providers: [CollectionReminders], exports: [CollectionReminders] })
export class CollectionsCoreModule {}
