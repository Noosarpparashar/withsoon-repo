// Illustrative ordered assignments: index zero is the preferred replica.
export const KAFKA_REPLICA_ASSIGNMENTS = [
  [1, 2, 3],
  [2, 3, 1],
  [3, 1, 2],
  [1, 3, 2],
  [2, 1, 3],
  [3, 2, 1],
] as const;
