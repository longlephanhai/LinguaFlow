resource "render_web_service" "backend" {
  name              = var.service_name
  plan              = var.plan
  region            = var.region
  health_check_path = "/health"

  runtime_source = {
    image = {
      image_url = var.ghcr_image_url
      tag       = var.image_tag
    }
  }

  env_vars = {
    NODE_ENV = {
      value = "production"
    }
    PORT = {
      value = var.port
    }
    MONGODB_URI = {
      value = var.mongodb_uri
    }
    GEMINI_API_KEY = {
      value = var.gemini_api_key
    }
    JWT_SECRET = {
      value = var.jwt_secret
    }
    JWT_REFRESH_SECRET = {
      value = var.jwt_refresh_secret
    }
    JWT_EXPIRATION = {
      value = var.jwt_expiration
    }
    JWT_REFRESH_EXPIRATION = {
      value = var.jwt_refresh_expiration
    }
    CORS_ORIGIN = {
      value = var.cors_origin
    }
  }

  # Application rollouts update the active image tag via Render Deploy Hook in CD,
  # so Terraform manages infrastructure & env vars without drifting on every commit SHA.
  lifecycle {
    ignore_changes = [
      runtime_source.image.tag,
    ]
  }
}

