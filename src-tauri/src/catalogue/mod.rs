pub mod cache;
pub mod matcher;
pub mod model;
pub mod service;

pub use matcher::CatalogueMatch;
pub use service::{CatalogueService, refresh_remote};
