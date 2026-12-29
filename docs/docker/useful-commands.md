# Docker Useful Commands

## Containers

| Command | Description |
|---|---|
| `docker ps` | List running containers |
| `docker ps -a` | List all containers, including stopped ones |
| `docker run -d --name <name> -p 8080:80 <image>` | Run a container in the background with a port mapping |
| `docker stop <name>` | Stop a container |
| `docker start <name>` | Start a stopped container |
| `docker rm <name>` | Remove a container (`-f` to force) |
| `docker logs -f <name>` | Follow a container's logs |
| `docker exec -it <name> sh` | Open a shell inside a running container |
| `docker stats` | Show live CPU and memory usage |

## Images

| Command | Description |
|---|---|
| `docker images` | List local images |
| `docker pull <image>` | Download an image |
| `docker build -t <name> .` | Build an image from the Dockerfile in the current folder |
| `docker rmi <image>` | Remove an image |

## Volumes and Networks

| Command | Description |
|---|---|
| `docker volume ls` | List volumes |
| `docker volume rm <name>` | Remove a volume (its data is deleted) |
| `docker network ls` | List networks |

## Cleanup

| Command | Description |
|---|---|
| `docker system prune` | Remove stopped containers, unused networks, and dangling images |
| `docker system prune -a --volumes` | Remove all unused images and volumes too (**deletes data**) |

## Docker Compose

| Command | Description |
|---|---|
| `docker compose up -d` | Create and start all services in the background |
| `docker compose down` | Stop and remove containers and networks |
| `docker compose down -v` | Same as above, and also delete volumes (**deletes data**) |
| `docker compose ps` | List the project's containers |
| `docker compose logs -f <service>` | Follow a service's logs |
| `docker compose restart <service>` | Restart a service |
| `docker compose exec <service> sh` | Open a shell inside a service |
| `docker compose pull` | Pull the latest images |
| `docker compose config` | Validate and print the final compose file |

## Docker Compose with Flags

| Command | Description |
|---|---|
| `docker compose -f docker-compose.yml up -d` | Start services from a specific compose file |
| `docker compose -f docker-compose.yml -f docker-compose.override.yml up -d` | Merge several compose files (later files override earlier ones) |
| `docker compose -f docker-compose.yml down` | Stop and remove services from a specific compose file |
| `docker compose -f docker-compose.yml logs -f <service>` | Follow a service's logs for a specific compose file |
| `docker compose -p <project> up -d` | Start with a custom project name |
| `docker compose --env-file .env.dev up -d` | Load variables from a specific env file |
| `docker compose up -d <service>` | Start only one service (and its dependencies) |
| `docker compose up -d --build` | Rebuild images before starting |
| `docker compose up -d --force-recreate` | Recreate containers even if nothing changed |
| `docker compose up -d --pull always` | Pull the newest images before starting |
| `docker compose logs -f --tail 100 <service>` | Follow logs, starting from the last 100 lines |
| `docker compose down --remove-orphans` | Also remove containers that are no longer in the compose file |
| `docker compose run --rm <service> <command>` | Run a one-off command in a new container, then remove it |
| `docker compose build --no-cache` | Rebuild images without using the cache |
