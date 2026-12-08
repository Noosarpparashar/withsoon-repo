# What is an in-sync replica (ISR)?

An **in-sync replica** is a partition replica that satisfies Kafka's synchronization and liveness requirements relative to the leader. Kafka dynamically maintains the **ISR set**, which includes the partition leader during normal operation.

ISR membership supports replicated-write guarantees and safe leader recovery. It does not require every member to have exactly the leader's latest offset at every instant. Also, the current ISR is not always the complete set of safe election candidates: newer Kafka versions can separately track Eligible Leader Replicas (ELR).

## 1. How does ISR work?

Suppose orders has one partition, replication factor 3, and replicas assigned to three brokers. Broker 1 leads partition 0; Brokers 2 and 3 hold follower copies.

[kafka-reference:isr-replication-flow]

The producer sends records to the leader. Followers **fetch from the leader** and append corresponding records using the same offsets. While they satisfy the applicable synchronization requirements, they remain in the ISR.

There is one logical partition with three copies, not three independently assigned consumer partitions. An assigned follower can remain a replica even while outside the ISR.

## 2. What happens when a replica falls behind?

A network interruption, slow disk, overloaded CPU, or replication-capacity bottleneck can stop a follower from keeping up. The leader removes it from ISR when the applicable lag/liveness conditions are exceeded.

```properties
replica.lag.time.max.ms=30000
```

The Kafka 4.1 broker default is **30,000 milliseconds, or 30 seconds**. The setting concerns a follower failing to fetch or failing to catch up to the leader's log end within the configured period. It is not a fixed maximum number of missing records, nor a guarantee of failure detection at an exact wall-clock instant.

[kafka-reference:replica-isr-progress]

In this illustration, Broker 3 is outside ISR because it exceeded the allowed lag conditions, not simply because it is four records behind. Once it recovers and catches up sufficiently, Kafka can add it back automatically. The replication factor stays three throughout this shrink-and-expand cycle.

Do not increase the timeout as the only response to frequent ISR churn: investigate replication throughput, disks, network, pauses, and broker load.

## 3. Replication factor versus ISR versus minimum ISR

| Concept | Meaning | Example |
| - | - | - |
| Replication factor | Number of assigned partition copies, including the leader | 3 |
| Current ISR | Replicas currently considered in-sync, including the leader | 2 |
| min.insync.replicas | Minimum ISR size for a successful acks=all write | 2 |

Replication factor normally changes only through an explicit replica-assignment change. ISR membership can change dynamically without creating or deleting logical partitions. Minimum ISR is a configured durability/availability threshold, not the number of replicas to wait for when more are currently in sync.

## 4. Relationship between ISR and acks=all

For replication factor 3:

```properties
# Topic configuration
min.insync.replicas=2

# Producer configuration (a separate client configuration)
acks=all
enable.idempotence=true
```

Use the simulator to vary the current ISR, replication factor, and minimum ISR. It starts at RF=3, ISR=2, minimum ISR=2, and acks=all.

[kafka-reference:acks-isr-simulator]

| Current ISR size | Stable-state acks=all outcome with minimum ISR 2 |
| - | - |
| 3 | Success after all 3 current ISR members meet replication requirements |
| 2 | Success after both current ISR members meet replication requirements |
| 1 | Rejected because current ISR is below 2 |

**acks=all means the current ISR, not every assigned replica and not merely the minimum ISR count.** Membership can change during a request; the table assumes stable membership and no other errors.

Kafka can return NotEnoughReplicasException or NotEnoughReplicasAfterAppendException when the minimum cannot be met, depending on timing. A failed write can have reached a log before the error; handle retries and uncertain outcomes appropriately. Idempotence protects compatible producer retries, not arbitrary repeated business events.

Minimum ISR does not turn acks=0 or acks=1 into replicated-write confirmations. Consumer visibility and high-watermark behavior also depend on the Kafka version and enabled replication features. A successful acknowledgement does not promise a per-record fsync on each broker or completed downstream processing.

## 5. What happens if the partition leader fails?

Consider assigned replicas [1, 2, 3], leader 1, and ISR [1, 2]. Broker 3 is outside ISR and, in this example, is also not tracked as a safe ELR candidate.

[kafka-reference:isr-leader-eligibility]

If Broker 1 fails, available in-sync Broker 2 can become leader when the controller can complete the election. With only Broker 2 remaining in ISR and minimum ISR 2, **leader availability alone does not mean new acks=all writes can succeed**. Writes can resume once the required in-sync membership is restored.

Without a safe available candidate, Kafka can leave the partition unavailable rather than promote a potentially stale replica.

```properties
unclean.leader.election.enable=false
```

Unclean election can trade data safety for availability by allowing a candidate that may lack committed data. Enabling it can lose previously acknowledged records.

**ELR distinction:** In Kafka versions and clusters using Eligible Leader Replicas, the controller can track certain replicas outside the current ISR that are still safe candidates under that protocol. Electing such an ELR is different from electing an arbitrary stale replica through unclean election. Do not assume every out-of-ISR replica is either always safe or always ineligible.

## 6. Production configuration starting point

| Setting or operation | Starting choice |
| - | - |
| Replication factor at topic creation/replica assignment | 3 |
| Topic min.insync.replicas | 2 |
| Producer acks | all |
| Producer enable.idempotence | true |
| Topic unclean.leader.election.enable | false |

Replication factor is established through topic creation or replica reassignment; replication.factor is not a general topic configuration property to set alongside minimum ISR. For example, creating a new illustrative topic on at least three eligible brokers:

```bash
kafka-topics.sh \
  --bootstrap-server localhost:9092 \
  --create \
  --topic orders \
  --partitions 1 \
  --replication-factor 3 \
  --config min.insync.replicas=2 \
  --config unclean.leader.election.enable=false
```

This is a starting design, not a universal configuration. RF=3/minimum ISR=2 can continue accepting writes after one replica failure if the remaining copies are healthy and sufficiently synchronized and any required leader election succeeds. Rack placement, controller-quorum availability, storage durability, and failure timing still matter.

## 7. Important ISR monitoring metrics

| Metric | Significance |
| - | - |
| UnderReplicatedPartitions | Current ISR size is smaller than the assigned replica count |
| UnderMinIsrPartitionCount | Current ISR size is below minimum ISR; investigate write availability |
| AtMinIsrPartitionCount | ISR size equals minimum ISR; no additional member can be lost while preserving that write threshold |
| IsrShrinksPerSec | Rate of ISR shrink events |
| IsrExpandsPerSec | Rate of ISR expansion events |
| OfflinePartitionsCount | Controller-observed offline partitions; in Kafka 4.1 KRaft documentation this metric excludes internal partitions |

These names have different scopes: the ISR counts/rates are broker ReplicaManager metrics, while OfflinePartitionsCount is controller-side. Check the deployment's metric names, labels, and aggregation before building alerts.

Frequent shrinkage can indicate network, disk, CPU, or replication-capacity problems. Correlate it with produce latency/errors, follower lag, broker resource usage, and changes in minimum-ISR counts. A partition can be under-replicated while still accepting writes, or have a leader while rejecting new acks=all writes.

## Interview-ready answer

An in-sync replica is a Kafka partition copy that meets the leader's synchronization requirements. The ISR includes the leader and changes as followers fall behind or catch up. It underpins replicated-write durability and normal leader recovery.

With acks=all, successful writes must satisfy replication across the current ISR, while min.insync.replicas sets the minimum required ISR size. Replication factor describes assigned copies and can remain unchanged while the ISR shrinks. Safe leader eligibility can also include separately tracked ELRs in newer Kafka deployments.
