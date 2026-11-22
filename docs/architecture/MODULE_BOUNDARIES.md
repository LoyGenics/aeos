# Module boundaries and ownership

`services/core-api` is one deployable with namespaced bounded contexts.

| Context | Owns (tables) | Code | May depend on |
|---|---|---|---|
| Organizations | enterprises, companies, org_units, blueprint_imports, organization_change_events | `app/models/organizations/`, `app/policies/organizations/` | Workforce (positions as unit heads), Capabilities (ownership on import), Governance |
| Workforce | roles, positions, reporting_lines, agents, position_assignments | `app/models/workforce/`, `app/policies/workforce/` | Organizations (org units), Governance |
| Capabilities | capabilities, capability_ownerships | `app/models/capabilities/`, `app/policies/capabilities/` | Organizations (org units) |
| Identity & Access | principals, identity_sessions, api_tokens, access_grants | `app/models/identity/`, `app/policies/visibility.rb` | Organizations (enterprise, company scope), Workforce (AI principal → agent), Governance |
| Governance | audit_events, outbox_events | `app/models/governance/`, `lib/aeos/contracts.rb` | none (leaf; everyone may record audit events / publish) |
| API v1 (delivery) | — | `app/controllers/api/v1/`, `app/serializers/api/v1/` | all contexts, read-only through models/policies |

Rules
1. A context writes only its own tables, except through a documented
   application service. Current cross-context writers:
   - `Organizations::BlueprintImporter` — writes Workforce roles/positions/
     reporting lines and Capabilities ownerships as part of applying a blueprint;
     ends assignments of retired positions. It never creates agents.
   - `Workforce::InitialStaffing` — writes agents and assignments only.
2. Controllers never contain business rules; they authorize, call models/
   services, and serialize.
3. Serializers only read preloaded associations; N+1 risks are handled in controllers.
4. Every integration event goes through `Governance::Events.publish!`
   (schema-validated); every security-relevant action records a
   `Governance::AuditEvent`.
5. No circular *write* dependencies between contexts. Static enforcement
   (Packwerk) is deferred until violations are plausible — reviewers check rule 1.

Planned contexts (not yet created): Work Management, Finance & Metering,
Knowledge Registry, Federation, Delivery & Acceptance, Organizational Evolution,
Customer Intake. They will follow the same layout.
