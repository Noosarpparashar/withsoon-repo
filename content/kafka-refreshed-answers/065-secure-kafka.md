# How do you secure Kafka?

**Secure Kafka through authentication, least-privilege authorization, TLS, storage encryption, network isolation, and monitoring.** Each layer addresses a different exposure. Authenticating an application does not automatically authorize it to read or write every topic.

| Security layer | Purpose | Mechanism |
| - | - | - |
| Authentication | Establish identity | SASL or mutual TLS; MSK IAM where supported |
| Authorization | Limit permitted operations | Kafka ACLs; provider-specific IAM or RBAC where available |
| Encryption | Protect confidentiality | TLS in transit plus infrastructure or payload encryption at rest |
| Network security | Limit reachable endpoints | Private networks, firewalls, and isolated listeners |
| Auditing | Detect and investigate misuse | Configured security logs, metrics, and retained audit evidence |

## 1. Security architecture

[kafka-reference:security-layered-architecture]

Apply controls to clients, brokers, controllers, storage, and surrounding services. A private network does not replace identity checks, and TLS does not replace resource permissions.

## 2. Authentication: verify identity

| Mechanism | Description |
| - | - |
| TLS with required client certificates (mTLS) | Authenticate the client certificate as well as the server |
| SASL/PLAIN | Username/password authentication; use TLS |
| SASL/SCRAM-SHA-256 | Challenge-response authentication; use TLS |
| SASL/SCRAM-SHA-512 | SCRAM using SHA-512; use TLS |
| SASL/GSSAPI | Kerberos-based authentication |
| SASL/OAUTHBEARER | Token authentication with properly configured production validation |
| AWS IAM for Amazon MSK | AWS identity-based access using supported MSK client integration |

SASL/SCRAM over TLS, mTLS, and properly integrated OAuth over TLS are common choices. They require provisioned identities, trusted certificates or identity providers, and matching listener/client configuration.

SSL is Kafka's configuration name for TLS transport. Server-side TLS alone does not require a client certificate. For certificate-based client authentication, require mTLS on the appropriate listener; merely requesting a certificate can still permit clients without one.

For OAuth, validate tokens with the production identity-provider integration, including applicable signature, issuer, audience, and expiry checks. Do not use unsecured test-token settings in production. MSK IAM is a service integration, not a generic Apache Kafka authentication mechanism enabled by naming it in a client file.

### Example client properties

This Java client template uses a provisioned SCRAM identity and a trusted broker certificate chain:

```properties
bootstrap.servers=kafka-broker:9093
security.protocol=SASL_SSL
sasl.mechanism=SCRAM-SHA-512

sasl.jaas.config=org.apache.kafka.common.security.scram.ScramLoginModule required \
    username="order-service" \
    password="<SECRET>";

ssl.truststore.location=/etc/kafka/truststore.jks
ssl.truststore.type=JKS
ssl.truststore.password=<SECRET>
ssl.endpoint.identification.algorithm=https
```

The angle-bracket values are placeholders, not automatic secret-manager lookups. Inject properly escaped secrets through the deployment's supported mechanism. Protect generated files and avoid exposing credentials in source control, shell history, logs, or process arguments.

Use a separate identity for each application. The Spark identity in the ACL examples below is spark-service, not the order-service producer identity above. This snippet does not configure the broker listener, create SCRAM credentials, or grant permissions.

## 3. Authorization: scope resource access

Apache Kafka's built-in StandardAuthorizer enforces ACLs on resources such as topics, groups, clusters, and transactional IDs. RBAC is an additional capability of some distributions or services; it is not the built-in Apache Kafka ACL model.

[kafka-reference:security-identity-versus-permission]

An illustrative least-privilege policy includes:

| Application | Resource | Permission |
| - | - | - |
| Order service | orders-topic | Write and required metadata access |
| Spark service | orders-topic | Read and required metadata access |
| Spark service | spark-orders-group | Read for its authorized group |
| Payment service | payments-topic | Write and required metadata access |
| Reporting service | payments-topic | Read; group permissions configured separately |
| Unapproved service | payments-topic | Denied when no applicable grant exists |

The table is a policy illustration, not a complete ACL set. Effective access also depends on matching resource patterns, deny rules, principal mapping, and superuser privileges.

### Enable authorization in a self-managed KRaft cluster

```properties
authorizer.class.name=org.apache.kafka.metadata.authorizer.StandardAuthorizer
allow.everyone.if.no.acl.found=false
super.users=User:admin
```

Configure the authorizer consistently on brokers and controllers. Plan required internal broker/controller identities and permissions as well as administrative access before rollout. The three lines above are not a complete cluster security configuration.

Keep the superuser list minimal. User:admin must match the actual authenticated principal; an mTLS principal may initially be a certificate distinguished name unless a mapping rule changes it. Client ID and consumer group ID are not substitutes for authenticated identity.

### Grant producer access

For a precreated topic, an authorized administrator could apply:

```bash
kafka-acls.sh \
  --bootstrap-server kafka:9093 \
  --command-config admin.properties \
  --add \
  --allow-principal User:order-service \
  --operation Write \
  --operation Describe \
  --topic orders-topic
```

### Grant consumer access

```bash
kafka-acls.sh \
  --bootstrap-server kafka:9093 \
  --command-config admin.properties \
  --add \
  --allow-principal User:spark-service \
  --consumer \
  --topic orders-topic \
  --group spark-orders-group
```

admin.properties must contain appropriate administrator authentication and TLS settings. These shell commands are examples of permission changes, not commands to run with application credentials. Review their target cluster and effective permissions before use.

The consumer convenience option grants topic Read/Describe and group Read. The fixed group example assumes that exact group identity is used. Spark Structured Streaming normally generates unique group IDs; align narrowly scoped group-prefix ACLs with its configured groupIdPrefix when appropriate. Do not force independent queries to share a group just to fit one ACL.

Grant additional transactional-ID, idempotent-production, or administrative privileges only as required by the application's APIs and Kafka version. Test intended operations and expected denials without granting blanket cluster access. Kafka ACLs do not natively inspect fields or rows inside a message.

## 4. Encrypt all communication paths

| Kafka protocol name | Client authentication | Transport encryption | Deployment guidance |
| - | - | - | - |
| PLAINTEXT | None | None | Avoid for production data paths |
| SSL | mTLS when required; otherwise no client-certificate identity | TLS | Configure client authentication and trust deliberately |
| SASL_PLAINTEXT | SASL | None | Avoid unencrypted production data paths |
| SASL_SSL | SASL; optional additional TLS client checks | TLS | Configure a suitable SASL mechanism and trust |

[kafka-reference:security-tls-boundaries]

Cover producer-to-broker, broker-to-consumer, inter-broker, broker-to-controller, and controller-to-controller traffic. Configure listener protocol mappings, trust, and identities for each role; one secure client listener does not secure every internal path.

Keep hostname verification enabled. Certificates must cover the actual advertised endpoints clients use. Restrict trust to the intended certificate authorities, use supported TLS versions and ciphers, protect private keys, and test certificate renewal before expiry.

## 5. Encrypt stored data

TLS ends at the connection endpoints; it does not encrypt Kafka's log segments on disk. Apache Kafka does not provide transparent encryption of its stored log files. Use storage encryption and protect replicas, controller metadata, backups, archives, and tiered storage as applicable.

| Environment | Encryption mechanism |
| - | - |
| AWS self-managed Kafka | Encrypted EBS or other encrypted storage with suitable KMS controls |
| Amazon MSK | Managed at-rest encryption integrated with AWS KMS |
| GCP | Encrypted persistent storage with appropriate key access controls |
| On-premises | LUKS, encrypted filesystems, or encrypted volumes |
| Sensitive payloads | Application-level encryption with separately managed keys |

Disk encryption protects a different boundary from payload encryption. It does not prevent an authorized broker process or application from reading accessible data. Payload encryption can restrict who can decrypt values, but affects inspection, processing, and key-management requirements.

## 6. Restrict network exposure

- Use private networks and private connectivity where appropriate.
- Restrict broker ports with security groups and firewalls.
- Keep controller and administrative endpoints away from application networks.
- Separate development, staging, and production identities and connectivity.
- Disable unnecessary unsecured listeners and verify advertised endpoints are reachable only by intended clients.
- Secure JMX, metrics, management interfaces, and service-to-service connections separately.

Use VPC peering, PrivateLink, VPN, or another supported connectivity pattern according to the deployment. Network reachability should be narrow even when authentication and TLS are enabled.

## 7. Manage credentials and keys

Use a central secret-management system such as AWS Secrets Manager, HashiCorp Vault, GCP Secret Manager, or Azure Key Vault. Supported runtime integrations or configuration providers must resolve the secrets; Kafka does not automatically understand arbitrary secret-manager placeholders.

Assign distinct service identities, restrict secret access, rotate credentials and certificates, and revoke obsolete access. Test how renewed credentials are picked up by clients and brokers. A secret store alone does not rotate every connected process.

## 8. Minimize sensitive data

The following records are fictional examples. Avoid publishing unnecessary identifiers:

```json
{
  "customer_id": "C101",
  "account_number": "123456789012",
  "transaction_amount": 50000,
  "pan": "ABCDE1234F"
}
```

Where requirements permit, publish reduced or tokenized data instead:

```json
{
  "customer_id": "C101",
  "account_number": "XXXXXXXX9012",
  "transaction_amount": 50000,
  "pan_token": "tok_8a72bc"
}
```

Masking is not encryption or guaranteed anonymization. Protect token lookup systems and decryption keys, and inspect message keys, headers, logs, dead-letter topics, and exports as well as values. Resource ACLs do not selectively hide one field from an otherwise authorized topic reader.

## 9. Monitor and audit security activity

| Metric or event | Potential issue |
| - | - |
| Failed authentication | Invalid credentials or access attempts |
| Authorization failures | Operations outside a principal's permissions |
| Unexpected ACL or policy changes | Privilege escalation or configuration drift |
| Unusual traffic volume | Abuse, exfiltration, or an unexpected workload |
| Certificate expiration | Upcoming connectivity failure |
| Unexpected topic deletion | Administrative misuse or deployment error |
| Connection spikes | Resource abuse or denial-of-service pressure |

Collect relevant broker, authorizer, client, network, and administrative logs into an appropriate monitoring or SIEM platform. Configure collection and retention explicitly, restrict access to the evidence, and avoid logging sensitive payloads or credentials.

Do not assume every successful read/write is audited by default. Verify what is captured, including successful administrative changes and denied operations, and test alerts. Metrics alone do not form a complete audit trail.

Configure client quotas and connection controls for resource protection. Secure Schema Registry, Kafka Connect, REST gateways, monitoring endpoints, and dead-letter topics independently; broker authentication does not automatically secure those services.

## 10. Amazon MSK security

[kafka-reference:security-msk-policy-routing]

| Requirement | AWS approach |
| - | - |
| Authentication | IAM integration, SASL/SCRAM, or supported mTLS configuration |
| Authorization | IAM policies for IAM identities; Kafka ACLs for applicable non-IAM identities |
| Encryption in transit | Explicitly configured TLS paths and supported listeners |
| Encryption at rest | MSK storage encryption with AWS KMS |
| Credentials | IAM role credentials or appropriately managed SCRAM/certificate material |
| Network isolation | Private connectivity, VPC routing, and security groups |
| Operational monitoring | CloudWatch and configured broker logging |
| Administrative auditing | CloudTrail for supported MSK and Kafka actions |

MSK IAM access control handles both authentication and authorization. Kafka ACLs do not govern IAM-authenticated identities. For SCRAM or certificate-based identities, configure the relevant Kafka ACL policy and service prerequisites instead.

Choose authentication, endpoints, and client libraries supported by the particular MSK offering. For SCRAM, follow MSK's Secrets Manager and KMS requirements; it is not sufficient to create an arbitrary secret. Prefer role-based temporary credentials over embedded long-lived AWS keys.

CloudTrail covers documented actions, not an automatic per-record read/write audit. Validate event coverage for the authentication path and services in use, and combine it with the required broker and application evidence.

## 11. Production review checklist

[kafka-reference:security-review-checklist]

Validate allowed and denied operations using separate identities, verify certificate and credential renewal, and review effective policies after changes. Keep patching and recovery procedures current.

## 12. Interview-ready answer

I secure Kafka with verified service identities, least-privilege authorization, TLS across client and internal paths, and encrypted storage. I isolate listeners and networks, manage credentials and keys centrally, and minimize sensitive payloads.

For self-managed Kafka I use appropriately scoped ACLs; for MSK IAM identities I use IAM policies. I also secure the surrounding services, apply quotas, test expected denials and rotation, and collect security evidence. Authentication is one layer of the design, not the entire security boundary.
