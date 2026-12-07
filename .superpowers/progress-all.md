# Ledger: roadmap M2–M10 (user: "làm hết luôn, xong cái nào commit cái đó")
M2.1: done — http.rs. Ruling: tests use in-process FakeTransport (twin of fakeFetch) instead of wiremock; reqwest covered by one local-TCP test — faster, no extra dev-deps — cost: reqwest glue less covered.
M2.2: done — jira client/mapper/tasks (mapper works on serde_json::Value for tolerance).
