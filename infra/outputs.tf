output "backend_service_id" {
  description = "Render service ID (used for Deploy Hook / API triggers)"
  value       = render_web_service.backend.id
}

output "backend_service_slug" {
  description = "Render service slug"
  value       = render_web_service.backend.slug
}

output "backend_service_url" {
  description = "Public HTTPS URL of the LinguaFlow backend on Render"
  value       = render_web_service.backend.url
}

