variable "render_api_key" {
  type        = string
  description = "Render API key (or leave null to read RENDER_API_KEY env var)"
  default     = null
  sensitive   = true
}

variable "render_owner_id" {
  type        = string
  description = "Render Owner/Workspace ID (or leave null to read RENDER_OWNER_ID env var)"
  default     = null
}

variable "service_name" {
  type        = string
  description = "Render web service name"
  default     = "linguaflow-api"
}

variable "plan" {
  type        = string
  description = "Render instance plan"
  default     = "free"

  validation {
    condition     = contains(["free", "starter", "standard", "pro", "pro_plus", "pro_max", "pro_ultra"], var.plan)
    error_message = "plan must be a valid Render web service plan."
  }
}

variable "region" {
  type        = string
  description = "Render deployment region"
  default     = "singapore"

  validation {
    condition     = contains(["oregon", "frankfurt", "ohio", "virginia", "singapore"], var.region)
    error_message = "region must be one of: oregon, frankfurt, ohio, virginia, singapore."
  }
}

variable "ghcr_image_url" {
  type        = string
  description = "Public GHCR container image URL without tag"
  default     = "ghcr.io/longlephanhai/linguaflow-backend"
}

variable "image_tag" {
  type        = string
  description = "Initial container image tag on GHCR"
  default     = "latest"
}

variable "port" {
  type        = string
  description = "HTTP port exposed by the NestJS server inside the container"
  default     = "10000"
}

variable "mongodb_uri" {
  type        = string
  description = "MongoDB Atlas connection string"
  sensitive   = true
}

variable "gemini_api_key" {
  type        = string
  description = "Google Gemini API key"
  sensitive   = true
}

variable "jwt_secret" {
  type        = string
  description = "Access token signing secret"
  sensitive   = true
}

variable "jwt_refresh_secret" {
  type        = string
  description = "Refresh token signing secret"
  sensitive   = true
}

variable "jwt_expiration" {
  type        = string
  description = "Access token TTL"
  default     = "15m"
}

variable "jwt_refresh_expiration" {
  type        = string
  description = "Refresh token TTL"
  default     = "7d"
}

variable "cors_origin" {
  type        = string
  description = "Comma-separated allowed CORS origins (e.g. Vercel URL and chrome-extension://*)"
  default     = "https://linguaflow.vercel.app,chrome-extension://*"
}

