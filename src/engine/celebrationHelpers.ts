export function shouldCelebrateChapterCompletion(params: {
  wasCompleted: boolean;
  nowCompleted: boolean;
  completedTopicsCount?: number;
  totalTopicsCount?: number;
  justCompletedAllTopics?: boolean;
}): boolean {
  if (!params.wasCompleted && params.nowCompleted) {
    return true;
  }
  if (
    params.justCompletedAllTopics &&
    (params.totalTopicsCount ?? 0) > 0 &&
    (params.completedTopicsCount ?? 0) >= (params.totalTopicsCount ?? 0)
  ) {
    return true;
  }
  return false;
}

export function shouldCelebrateGoalCompletion(params: {
  priority: 'high' | 'normal';
  prevStatus: 'active' | 'completed';
  nextStatus: 'active' | 'completed';
}): boolean {
  return params.priority === 'high' && params.prevStatus !== 'completed' && params.nextStatus === 'completed';
}
