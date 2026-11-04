variable "region" {
  type    = string
  default = "eu-west-1"
}

variable "environment" {
  type    = string
  default = "production"
}

variable "public_url" {
  type        = string
  description = "The public https address, such as https://os.example.com. Becomes AUTH_URL."
}

variable "certificate_arn" {
  type        = string
  description = "ACM certificate for the public address, in the same region."
}

variable "image_tag" {
  type        = string
  description = "The tag pushed to both ECR repositories. Tags are immutable, so use the git commit."
}

variable "enabled_secrets" {
  type        = list(string)
  description = "Secrets that have a value in Secrets Manager. A task fails to start if it is given an empty one."
  default     = ["DATABASE_URL", "DIRECT_URL", "AUTH_SECRET", "ENCRYPTION_KEY"]
}

variable "mpesa_env" {
  type    = string
  default = "sandbox"
  validation {
    condition     = contains(["sandbox", "production"], var.mpesa_env)
    error_message = "mpesa_env must be sandbox or production."
  }
}

variable "mpesa_shortcode" {
  type    = string
  default = ""
}

variable "app_cpu" {
  type    = number
  default = 512
}

variable "app_memory" {
  type    = number
  default = 1024
}

variable "app_count" {
  type    = number
  default = 2
}

variable "worker_cpu" {
  type    = number
  default = 256
}

variable "worker_memory" {
  type    = number
  default = 512
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}
