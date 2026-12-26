#!/bin/sh
set -eu

REALIP_CONF="/etc/nginx/snippets/realip.conf"
TRUSTED_FROM="${NGINX_REAL_IP_FROM:-}"

# Normalize commas and whitespace into spaces.
TRUSTED_FROM="$(printf '%s' "$TRUSTED_FROM" | tr ',\t\r\n' '    ')"

has_entry=0
for cidr in $TRUSTED_FROM; do
	has_entry=1
	break
done

if [ "$has_entry" -eq 0 ]; then
	if [ -w "$REALIP_CONF" ] || { [ ! -e "$REALIP_CONF" ] && [ -w "$(dirname "$REALIP_CONF")" ]; }; then
		cat << 'EOF' > "$REALIP_CONF"
# NGINX_REAL_IP_FROM is unset; realip directives are disabled for direct traffic.
EOF
	fi
	exit 0
fi

if [ ! -w "$REALIP_CONF" ] && { [ -e "$REALIP_CONF" ] || [ ! -w "$(dirname "$REALIP_CONF")" ]; }; then
	echo "ERROR: $REALIP_CONF is not writable while NGINX_REAL_IP_FROM is set" >&2
	exit 1
fi

TMP_CONF="$(mktemp)"
trap 'rm -f "$TMP_CONF"' EXIT

cat << 'EOF' > "$TMP_CONF"
# Generated at container startup from NGINX_REAL_IP_FROM.
EOF

for cidr in $TRUSTED_FROM; do
	if ! printf '%s' "$cidr" | grep -Eq '^([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(/[0-9]+)?|[0-9a-fA-F:]+(:[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)?(/[0-9]+)?)$'; then
		echo "ERROR: Invalid NGINX_REAL_IP_FROM entry: $cidr" >&2
		exit 1
	fi
	printf 'set_real_ip_from %s;\n' "$cidr" >> "$TMP_CONF"
done

cat << 'EOF' >> "$TMP_CONF"
real_ip_header X-Forwarded-For;
real_ip_recursive on;
EOF

cat "$TMP_CONF" > "$REALIP_CONF"
