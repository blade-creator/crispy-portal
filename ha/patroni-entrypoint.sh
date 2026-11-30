#!/bin/sh
set -e

# Substitute dynamic variables into the Patroni template.
# Other variables (scope, restapi listen, etcd3, postgresql) are passed
# directly via Docker's PATRONI_* env vars.
cp /etc/patroni/patroni.yml.template /tmp/patroni.yml
sed -i "s|\${POSTGRES_PASSWORD}|${POSTGRES_PASSWORD}|g"       /tmp/patroni.yml
sed -i "s|\${POSTGRES_REPL_PASSWORD}|${POSTGRES_REPL_PASSWORD}|g" /tmp/patroni.yml

# REST API password and pg_hba (see patroni.yml.template)
python3 - <<'PY'
import hashlib, ipaddress, json, os, socket, struct, sys

env = lambda k, d='': (os.environ.get(k) or d).strip()

# REST API password: PATRONI_RESTAPI_PASSWORD, or derived from the superuser
# password, which is already identical on every node (no extra step to update)
password = env('PATRONI_RESTAPI_PASSWORD')
if not password:
    secret = env('PATRONI_SUPERUSER_PASSWORD') or env('POSTGRES_SUPERUSER_PASSWORD')
    if not secret:
        sys.exit('patroni-entrypoint: no superuser password in .env (POSTGRES_SUPERUSER_PASSWORD)')
    password = hashlib.sha256(f'crispy-patroni-restapi:{secret}'.encode()).hexdigest()[:40]

# Trusted sources: this container's Docker network (local HAProxy and scripts),
# then the nodes. Invalid addresses are ignored.
trusted = []
with open('/proc/net/route') as f:
    for line in f.read().splitlines()[1:]:
        fields = line.split()
        if fields[1] != '00000000' and fields[7] != '00000000':  # not the default route
            dest = socket.inet_ntoa(struct.pack('<I', int(fields[1], 16)))
            mask = socket.inet_ntoa(struct.pack('<I', int(fields[7], 16)))
            trusted.append(str(ipaddress.ip_network(f'{dest}/{mask}', strict=False)))
for key in ('NODE1_IP', 'NODE2_IP', 'NODE3_IP', 'NODE_IP'):
    try:
        trusted.append(f'{ipaddress.IPv4Address(env(key))}/32')
    except ValueError:
        pass
trusted.append('127.0.0.1/32')
trusted = list(dict.fromkeys(trusted))

superuser = env('PATRONI_SUPERUSER_USERNAME', 'postgres')
replication = env('PATRONI_REPLICATION_USERNAME', 'replicator')
app_user = env('POSTGRES_USER', 'dashboard')

rules = ['local all all trust']
for net in trusted:
    rules.append(f'host replication {json.dumps(replication)} {net} md5')
    rules.append(f'host all {json.dumps(superuser)} {net} md5')
rules.append(f'host all {json.dumps(app_user)} 0.0.0.0/0 md5')
hba = '\n    '.join(f'- {json.dumps(r)}' for r in rules)

path = '/tmp/patroni.yml'
with open(path) as f:
    conf = f.read()
conf = conf.replace('@CRISPY_RESTAPI_PASSWORD@', json.dumps(password)).replace('@CRISPY_PG_HBA@', hba)
with open(path, 'w') as f:
    f.write(conf)
print('patroni-entrypoint: superuser and replication allowed from ' + ', '.join(trusted))
PY

exec patroni /tmp/patroni.yml
