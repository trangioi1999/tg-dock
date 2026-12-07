//! Plans the user is asked to confirm (a tag, a batch, a job). The UI gets an id; the write runs
//! only from the stored plan, and only within five minutes of planning.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const PLAN_TTL: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanError {
    /// Unknown id, or already used.
    Unknown,
    Expired,
}

impl PlanError {
    pub fn message(&self) -> &'static str {
        match self {
            PlanError::Unknown => {
                "Kế hoạch này không còn (đã chạy hoặc app vừa khởi động lại). Hãy làm lại."
            }
            PlanError::Expired => {
                "Kế hoạch đã quá 5 phút nên có thể không còn đúng. Hãy làm mới và thử lại."
            }
        }
    }
}

pub struct PlanStore<T> {
    ttl: Duration,
    next: Mutex<u64>,
    plans: Mutex<HashMap<String, (Instant, T)>>,
}

impl<T: Clone> Default for PlanStore<T> {
    fn default() -> Self {
        Self::new(PLAN_TTL)
    }
}

impl<T: Clone> PlanStore<T> {
    pub fn new(ttl: Duration) -> Self {
        PlanStore {
            ttl,
            next: Mutex::new(0),
            plans: Mutex::new(HashMap::new()),
        }
    }

    /// Keep a plan made at `now`; returns its id. Expired plans are dropped on the way.
    pub fn insert_at(&self, plan: T, now: Instant) -> String {
        let id = {
            let mut n = self.next.lock().expect("plan id lock");
            *n += 1;
            format!("plan-{}", *n)
        };
        let mut plans = self.plans.lock().expect("plans lock");
        plans.retain(|_, (at, _)| now.saturating_duration_since(*at) <= self.ttl);
        plans.insert(id.clone(), (now, plan));
        id
    }

    pub fn insert(&self, plan: T) -> String {
        self.insert_at(plan, Instant::now())
    }

    /// The plan, if still fresh at `now`. A plan can be taken once.
    pub fn take_at(&self, id: &str, now: Instant) -> Result<T, PlanError> {
        let (at, plan) = self
            .plans
            .lock()
            .expect("plans lock")
            .remove(id)
            .ok_or(PlanError::Unknown)?;
        if now.saturating_duration_since(at) > self.ttl {
            return Err(PlanError::Expired);
        }
        Ok(plan)
    }

    pub fn take(&self, id: &str) -> Result<T, PlanError> {
        self.take_at(id, Instant::now())
    }
}
