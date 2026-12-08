pub mod protocol;
pub mod server;
pub mod tools;

use serde_json::{Value, json};

#[derive(Debug, Clone)]
pub struct JsonRpcError {
    pub code: i64,
    pub message: String,
    pub data: Option<Value>,
}

impl JsonRpcError {
    #[must_use]
    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self {
            code: -32602,
            message: message.into(),
            data: None,
        }
    }

    #[must_use]
    pub fn method_not_found(message: impl Into<String>) -> Self {
        Self {
            code: -32601,
            message: message.into(),
            data: None,
        }
    }

    #[must_use]
    pub fn to_value(&self) -> Value {
        let mut obj = json!({
            "code": self.code,
            "message": self.message,
        });
        if let Some(data) = &self.data
            && let Some(map) = obj.as_object_mut()
        {
            map.insert("data".to_string(), data.clone());
        }
        obj
    }
}
