# How do you avoid data loss in Kafka?

**Prevent avoidable loss across the entire pipeline: preserve events before delivery, confirm replicated Kafka writes, save only completed consumer progress, and retain data long enough for recovery.** Producer, broker, consumer, and destination guarantees must work together.

Distinguish physical loss of records from skipped business processing. No single configuration guarantees zero loss under every possible failure, and retry-safe delivery does not by itself make external effects exactly once.

[kafka-reference:data-loss-protection-layers]

## 1. Producer: confirm delivery and recover unsent events

### Acknowledgments

| Setting | Confirmation | Remaining risk |
| - | - | - |
| acks=0 | No broker acknowledgment | Local completion does not prove Kafka received the record |
| acks=1 | Leader append acknowledged | An acknowledged record can be lost if the leader fails before replication |
| acks=all | Current ISR replication requirements satisfied | Still depends on minimum ISR, replica health, elections, and the failure model |

acks=all does not mean every configured replica is healthy, nor does it mean every replica has forced each record to physical disk. Use it together with replication and an appropriate minimum ISR.

### Retries and idempotence

Example Kafka Java producer settings:

```properties
acks=all
enable.idempotence=true
retries=2147483647
max.in.flight.requests.per.connection=5
delivery.timeout.ms=120000
```

Automatic retries handle supported transient failures. Idempotence prevents duplicate appends from those retries within its supported scope; it is not a general business-event deduplicator.

The large retry count does not mean infinite delivery attempts. The delivery timeout and unrecoverable errors can end the attempt. Observe delivery futures or callbacks and handle final errors rather than silently dropping the event. A successful send call may only mean the record entered the producer's memory buffer.

For critical events, persist a recoverable source, such as a transactional outbox committed with the business change, before publishing. Graceful shutdown helps drain buffers but does not protect against every crash. Outbox publication and application resubmission can still require stable event identity and downstream deduplication.

## 2. Broker: replication, safe elections, and failure domains

### Replication factor

Maintain an appropriate actual replica count across separate brokers. A common baseline is three copies, including the leader.

```properties
default.replication.factor=3
```

This broker default applies when new topics use that default. It does not change existing topics. Verify each important topic's actual replica assignments and replication factor; explicitly configure new topics where needed.

### Minimum in-sync replicas

For the topic's effective configuration:

```properties
min.insync.replicas=2
```

[kafka-reference:acks-current-isr-scenarios]

With RF3, minimum ISR2, and acks=all, stable ISR states illustrate the trade-off:

- Three ISR members: all three satisfy replication requirements before success.
- Two ISR members: both must satisfy them before success.
- One ISR member: the write cannot succeed under this minimum-ISR requirement.

The leader counts toward ISR. Minimum ISR2 does not mean waiting for exactly two replicas when all three remain in sync. ISR can change during a request, so applications must handle replication errors. Reduced write availability can be the correct outcome when durability requirements are not met.

### Safe leader election

```properties
unclean.leader.election.enable=false
```

Avoid electing a potentially incomplete replica merely to restore availability. Historically, clean candidates come from ISR; modern Kafka can also use safely tracked Eligible Leader Replicas when ELR is enabled. An eligible replica outside ISR is not automatically an unsafe unclean election.

Check the cluster version, ELR feature state, and effective configuration scope. In ELR-enabled clusters, some minimum-ISR configuration changes must be managed at cluster or topic scope rather than broker overrides.

### Rack or availability-zone placement

Example on one broker:

```properties
broker.rack=availability-zone-1
```

Assign each broker its real failure-domain label, then verify actual replica placement. Labels alone do not move existing replicas or guarantee resilience to a whole-zone failure. Protect the controller quorum and recovery infrastructure as well as the data replicas.

## 3. Consumer: complete effects before saving progress

For a custom Java consumer using explicit business-completion coordination:

```properties
enable.auto.commit=false
```

Commit only the next safe positions after the corresponding processing and durable output have completed. Disabling automatic commits alone does not establish that guarantee.

[kafka-reference:commit-failure-windows]

Committing ahead of unfinished work can skip that work on restart. Processing before committing allows replay after a crash, so protect repeated output with appropriate idempotency or atomic deduplication.

### Synchronous at-least-once example

This assumes an initialized consumer with automatic commits disabled. processAndPersist must finish durable work synchronously and throw on failure:

```java
try {
    while (true) {
        ConsumerRecords<String, String> records =
            consumer.poll(Duration.ofMillis(1000));

        for (ConsumerRecord<String, String> record : records) {
            processAndPersist(record);
        }

        consumer.commitSync();
    }
} finally {
    consumer.close();
}
```

The whole polled batch must succeed before this no-argument commit. Do not launch asynchronous writes and treat task submission as persistence. On processing or commit failure, stop or recover safely rather than logging the error and committing past unfinished records.

For parallel consumers, track safe contiguous progress per partition and coordinate ownership, rebalances, and in-flight work. Respect poll timing constraints. A crash after the destination write but before the offset commit can repeat that write; a primary-key upsert is replay-safe only when its actual update and ordering semantics support it.

### Offset reset policy

One explicit policy is:

```properties
auto.offset.reset=earliest
```

earliest selects the earliest retained position when no valid starting offset is available. It does not rewind a valid commit on every restart, recover expired records, or recreate compacted history. The default latest can skip existing retained data when a group has no valid starting position.

For pipelines that should stop for investigation rather than reset automatically, auto.offset.reset=none can be appropriate. Choose and monitor the policy deliberately; neither setting substitutes for sufficient retention and reliable progress storage.

### Quarantine failures durably

If policy permits continuing after a bad record, preserve it in a durable DLQ or quarantine destination with source topic, partition, offset, original data, and failure details. Advance only safe progress after confirmed publication and successful handling of preceding records.

Kafka transactions can coordinate Kafka DLQ output with the corresponding consumed offsets. Without an atomic protocol, a crash can duplicate quarantine writes, so preserve stable source identity and support reconciliation. Do not silently discard failures to reduce lag.

## 4. Retain data long enough for recovery

Example delete-retention settings:

```properties
cleanup.policy=delete
retention.ms=604800000
retention.bytes=-1
```

[kafka-reference:retention-time-window]

This example uses a seven-day time policy without a per-partition size-expiration limit. It is not unlimited disk capacity or an exact per-record deletion deadline: cleanup works on eligible segments and periodic checks.

Retention does not wait for consumers. Size limits, timestamps, traffic, downtime, and catch-up capacity affect the usable replay window. Compaction has different history semantics and can remove superseded values. Archive required history to an appropriate durable destination and test restoration; a Kafka topic is not automatically a permanent archive.

## 5. Use transactions for the covered Kafka boundary

Example roles and settings:

```properties
# Transactional producer
enable.idempotence=true
transactional.id=payment-processor-1

# Processing consumer / downstream transactional readers as appropriate
isolation.level=read_committed
enable.auto.commit=false
```

[kafka-reference:delivery-transaction-boundary]

These settings alone are not an implementation. Initialize transactions, begin them, include output records and the correct consumed offsets, then commit or abort with appropriate recovery. Use stable logical-instance identities without conflicting active ownership. Aborting does not automatically rewind a consumer's in-memory position.

Correct Kafka-to-Kafka transactions can protect committed output and input progress together; processing code may still execute again. Databases, object storage, REST APIs, emails, and other external effects need their own compatible write/progress protocol.

## 6. Monitor the failure signals

| Signal | What to investigate |
| - | - |
| UnderReplicatedPartitions | Replica health and recovery capacity |
| UnderMinIsrPartitionCount | Partitions below their minimum ISR requirement |
| OfflinePartitionsCount | Partition unavailability |
| UncleanLeaderElectionsPerSec | Potentially unsafe leadership recovery |
| Consumer lag and lag age | Backlog relative to retention and recovery capacity |
| Producer delivery failures and error rates | Events not confirmed delivered; application error handling |
| Disk utilization and storage health | Exhaustion, failed disks, and insufficient headroom |
| DLQ/quarantine volume and recovery status | Rejected input, reprocessing, and unresolved data gaps |

Metric names and scopes vary by version and component; some signals are application-level rather than universal broker metrics. Alert on failed delivery and stalled progress, not only average throughput. Reconcile source, accepted output, quarantine, and unresolved records according to the pipeline's filtering and transformation rules.

## 7. A baseline to validate for production

| Layer | Setting or mechanism | Baseline or requirement |
| - | - | - |
| Producer | acks | all |
| Producer | enable.idempotence | true with compatible client settings |
| Producer | retries | Positive/high, bounded by delivery timeout and failure handling |
| Producer | max.in.flight.requests.per.connection | 1 through 5 for this Java idempotent configuration |
| Topic | Actual replication factor | Commonly 3; verify placement |
| Topic/effective cluster policy | min.insync.replicas | Commonly 2 with RF3 and acks=all |
| Topic/cluster election policy | unclean.leader.election.enable | false where durability is prioritized |
| Custom consumer | enable.auto.commit | false for this explicit processing/commit design |
| Consumer | Offset commit | Only after corresponding durable work completes |
| Processing and sink | Replay handling | At-least-once with replay-safe effects, or an appropriate exactly-once commit protocol |
| Infrastructure | Replica placement | Separate failure domains, verified in actual assignments |
| Disaster recovery | Replication, archives, and recovery testing | Match the required recovery point and recovery time |

Validate the choices against the workload, failure model, version, storage, and recovery requirements. Asynchronous cross-cluster replication can lag; a local acknowledgment does not prove the event has reached a remote recovery cluster.

## 8. Can data still be lost?

Yes. Remaining failure paths include permanent loss of all usable replicas, retention deleting required input, accidental deletion, an unprotected producer buffer lost before delivery, ignored delivery failures, offsets saved ahead of durable processing, and disasters beyond the recovery design. A lagging asynchronous replica or incomplete archive can leave a recovery gap.

Recoverable infrastructure failures and deliberate retention expiry are different problems. Plan both durability and replay, protect operational access, and regularly test recovery rather than relying only on configured values.

## 9. Interview-ready answer

I reduce data-loss risk across producers, brokers, and consumers. I use confirmed replicated writes with acks=all, idempotence and handled retries, verify an appropriate actual replication factor and minimum ISR, avoid unsafe leader elections, and distribute replicas across failure domains.

Consumers save only completed durable progress and handle replay safely. I also configure sufficient retention, durable quarantine, monitoring, reconciliation, and tested disaster recovery. Kafka transactions can atomically protect Kafka output and consumed offsets, while external destinations need their own protocol.

RF3, minimum ISR2, and acks=all form a useful durability baseline, but they must be combined with correct application progress, retention, and recovery. They are not an absolute zero-loss guarantee.
