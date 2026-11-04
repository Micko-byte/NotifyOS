output "load_balancer_dns" {
  description = "Point your domain at this."
  value       = aws_lb.app.dns_name
}

output "app_repository" {
  value = aws_ecr_repository.app.repository_url
}

output "worker_repository" {
  value = aws_ecr_repository.worker.repository_url
}

output "cluster" {
  value = aws_ecs_cluster.main.name
}

output "worker_task_definition" {
  description = "Also runs migrations, as a one-off task."
  value       = aws_ecs_task_definition.worker.family
}

output "private_subnets" {
  value = aws_subnet.private[*].id
}

output "task_security_group" {
  value = aws_security_group.tasks.id
}
