#!/bin/sh
# Starts a Redis Cluster for the tests: 3 masters with a replica each, in one container.
#
#   sh test/redis/cluster.sh
#   REDIS_CLUSTER_URL=redis://127.0.0.1:7100 pnpm exec vitest run test/redis/cluster
#   docker rm -f hino-redis-cluster
#
# Another name and another first port: sh test/redis/cluster.sh hino-other 7200
#
# A node tells a client the address of the others. So each has the same port inside and outside
# the container, and says that it is on 127.0.0.1, which is right on both sides.
set -e
# Git Bash on Windows would make a Windows path of `/data`.
export MSYS_NO_PATHCONV=1
name="${1:-hino-redis-cluster}"
first="${2:-7100}"
image="${REDIS_IMAGE:-redis:7-alpine}"
last=$((first + 5))

# In memory: a node writes each change of the cluster to the disk and waits for it. On a slow disk the
# others take it for dead.
docker run -d --name "$name" --tmpfs /data -p "127.0.0.1:$first-$last:$first-$last" "$image" sh -c "
  for port in \$(seq $first $last); do
    mkdir -p /data/\$port
    redis-server --port \$port --cluster-port \$((port > 50000 ? port - 40000 : port + 10000)) --dir /data/\$port \
      --cluster-enabled yes --cluster-node-timeout 5000 --cluster-announce-ip 127.0.0.1 \
      --save '' --daemonize yes --logfile /data/\$port/log
  done
  for port in \$(seq $first $last); do
    until redis-cli -p \$port ping > /dev/null 2>&1; do sleep 0.2; done
  done
  redis-cli --cluster create \$(seq $first $last | sed s/^/127.0.0.1:/) --cluster-replicas 1 --cluster-yes
  exec sleep infinity" > /dev/null

for _ in $(seq 120); do
  if docker exec "$name" sh -c "
    for port in \$(seq $first $last); do
      redis-cli -p \$port cluster info | grep -q cluster_state:ok || exit 1
      redis-cli -p \$port info replication | grep -q 'master_link_status:down' && exit 1
    done
    [ \$(redis-cli -p $first cluster nodes | grep -c slave) = 3 ]" 2> /dev/null; then
    echo "redis://127.0.0.1:$first"
    exit 0
  fi
  sleep 1
done
docker logs "$name"
exit 1
