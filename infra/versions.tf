terraform {
  required_version = ">= 1.6.0"

  required_providers {
    render = {
      source  = "registry.terraform.io/render-oss/render"
      version = "~> 1.9.0"
    }
  }
}
