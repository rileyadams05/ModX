pub mod artwork;
pub mod coordinator;
pub mod database;
pub mod executable;
pub mod framework;
pub mod identity;
pub mod model;
pub mod provider;
pub mod providers;

pub use coordinator::{add_manual_game, launch_installation, refresh_artwork, scan, set_user_cover};
pub use model::LibrarySnapshot;
