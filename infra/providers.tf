# Reads RENDER_API_KEY and RENDER_OWNER_ID from environment variables by default,
# or explicitly from Terraform variables if supplied.
provider "render" {
  api_key  = var.render_api_key
  owner_id = var.render_owner_id
}

