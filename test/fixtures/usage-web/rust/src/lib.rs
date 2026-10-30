use std::collections::HashMap;

pub struct Store;

impl Store {
    pub fn new() -> Self { Self::build() }
    fn build() -> Self { Store }
    pub fn save(&self) {
        self.flush();
        helper();
        let c = |x: i32| x + 1;
        c(1);
        HashMap::<i32, i32>::new();
    }
    fn flush(&self) {}
}

#[inline]
pub fn helper() {}
