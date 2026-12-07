# Ledger: roadmap M2–M10 (user: "làm hết luôn, xong cái nào commit cái đó")
M2.1: done — http.rs. Ruling: tests use in-process FakeTransport (twin of fakeFetch) instead of wiremock; reqwest covered by one local-TCP test — faster, no extra dev-deps — cost: reqwest glue less covered.
M2.2: done — jira client/mapper/tasks (mapper works on serde_json::Value for tolerance).
M2.3: done — sprint report generic over TimeZone (app passes Local; tests use +07:00).
M2.4: done — gitlab client/mapper/dashboard (097ee2c). Send check test for loaders.
M2.5: done — mr.rs (454448b). Added UiErrorKind::Conflict for 409.
M2.6: done — linearb.rs (0cd4c9e).
M2.7: done — deploy.rs (9f8645b). Ruling: no tag → ahead=1 ("has new work"); compare failure → branch left out of ahead.
M2.8: done — board.rs (21bbb6b). Ruling: per-source events instead of whole-board "state" event; sources mr+linearb added; linearb needs only gitlab (bot name always defaulted).
