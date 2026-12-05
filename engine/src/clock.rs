//! Milliseconds from a monotonic clock. In the browser the host supplies it
//! (`env.now`, usually `performance.now`); natively it is `Instant`.

#[cfg(target_arch = "wasm32")]
mod host {
    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn now() -> f64;
    }
}

#[cfg(target_arch = "wasm32")]
pub fn now_ms() -> f64 {
    // SAFETY: a plain import that takes nothing and returns a number.
    unsafe { host::now() }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn now_ms() -> f64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}
