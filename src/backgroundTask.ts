import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { checkAndNotify } from './checkArticles';

const TASK_NAME = 'poe-rss-check';
const MINIMUM_INTERVAL_MINUTES = 15;

TaskManager.defineTask(TASK_NAME, async () => {
  try {
    const outcome = await checkAndNotify();
    if (outcome === 'failed') return BackgroundTask.BackgroundTaskResult.Failed;
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    console.error('Background task failed:', error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundTask(): Promise<void> {
  try {
    await BackgroundTask.registerTaskAsync(TASK_NAME, {
      minimumInterval: MINIMUM_INTERVAL_MINUTES,
    });

    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) {
      console.warn('Background task service is restricted on this device.');
    }
  } catch (error) {
    console.error('Background task registration failed:', error);
  }
}
