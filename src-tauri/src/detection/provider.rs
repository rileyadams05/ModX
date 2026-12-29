use super::model::{DetectedGame, GameSource};

pub trait GameProvider: Send + Sync {
    fn source(&self) -> GameSource;
    fn scan(&self) -> Result<Vec<DetectedGame>, String>;
}
