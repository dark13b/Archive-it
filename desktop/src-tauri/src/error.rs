use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    InvalidInput(String),

    #[error("{0}")]
    NotFound(String),

    #[error("Scanner capacity full (max 4 approved Trusted Scanners)")]
    CapacityFull,

    #[error("{0}")]
    ScannerOffline(String),

    #[error("Archive folder is not configured")]
    ArchiveNotSet,

    #[error("{0}")]
    FileExists(String),

    #[error("{0}")]
    FileMissing(String),

    #[error("{0}")]
    PathTraversal(String),

    #[error("Admin PIN is not configured yet")]
    PinNotConfigured,

    #[error("Admin PIN unlock token is missing or expired")]
    PinLocked,

    #[error("Admin PIN is invalid")]
    PinInvalid,

    #[error("PDF error: {0}")]
    Pdf(String),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("ADB error: {0}")]
    Adb(String),
}

impl AppError {
    /// Exact error code enum matching `protocol/tauri-ipc.md` §1.
    pub fn code(&self) -> &'static str {
        match self {
            AppError::InvalidInput(_) => "INVALID_INPUT",
            AppError::NotFound(_) => "NOT_FOUND",
            AppError::CapacityFull => "CAPACITY_FULL",
            AppError::ScannerOffline(_) => "SCANNER_OFFLINE",
            AppError::ArchiveNotSet => "ARCHIVE_NOT_SET",
            AppError::FileExists(_) => "FILE_EXISTS",
            AppError::FileMissing(_) => "FILE_MISSING",
            AppError::PathTraversal(_) => "PATH_TRAVERSAL",
            AppError::PinNotConfigured => "PIN_NOT_CONFIGURED",
            AppError::PinLocked => "PIN_LOCKED",
            AppError::PinInvalid => "PIN_INVALID",
            AppError::Pdf(_) => "PDF_ERROR",
            AppError::Io(_) => "IO_ERROR",
            AppError::Db(_) => "DB_ERROR",
            AppError::Adb(_) => "ADB_ERROR",
        }
    }

    pub fn http_status(&self) -> StatusCode {
        match self {
            AppError::InvalidInput(_) | AppError::PathTraversal(_) => StatusCode::BAD_REQUEST,
            AppError::PinInvalid | AppError::PinLocked => StatusCode::UNAUTHORIZED,
            AppError::PinNotConfigured => StatusCode::FORBIDDEN,
            AppError::NotFound(_) | AppError::FileMissing(_) => StatusCode::NOT_FOUND,
            AppError::CapacityFull | AppError::FileExists(_) | AppError::ScannerOffline(_) => {
                StatusCode::CONFLICT
            }
            AppError::ArchiveNotSet => StatusCode::PRECONDITION_FAILED,
            AppError::Pdf(_) | AppError::Io(_) | AppError::Db(_) | AppError::Adb(_) => {
                StatusCode::INTERNAL_SERVER_ERROR
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct IpcErrorBody {
    pub code: &'static str,
    pub message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        IpcErrorBody {
            code: self.code(),
            message: self.to_string(),
        }
        .serialize(serializer)
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = self.http_status();
        let body = IpcErrorBody {
            code: self.code(),
            message: self.to_string(),
        };
        (status, axum::Json(body)).into_response()
    }
}

/// Wire error body for `POST /api/v1/pages` matching `protocol/spec.md` §6.3.
#[derive(Debug, Clone, Serialize)]
pub struct HttpPageErrorBody {
    pub ack: bool,
    pub code: &'static str,
    pub error: String,
}

pub fn http_page_error(status: StatusCode, code: &'static str, message: impl Into<String>) -> Response {
    (
        status,
        axum::Json(HttpPageErrorBody {
            ack: false,
            code,
            error: message.into(),
        }),
    )
        .into_response()
}

pub type AppResult<T> = Result<T, AppError>;
