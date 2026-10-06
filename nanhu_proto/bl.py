# 把一个 .py 文件发到 Claude 专用 Blender（9877）里执行，打印结果
import socket, json, sys, os
path = os.path.abspath(sys.argv[1])
code = open(path).read().replace("__DIR__", os.path.dirname(path))
s = socket.create_connection(("127.0.0.1", 9877), 10); s.settimeout(600)
s.sendall(json.dumps({"type": "execute_code", "params": {"code": code}}).encode())
d = b""
while True:
    c = s.recv(1 << 20)
    if not c: break
    d += c
    try: r = json.loads(d); break
    except json.JSONDecodeError: pass
res = r.get("result", r)
print(res.get("result", res) if isinstance(res, dict) else res)
if r.get("status") != "success": print("STATUS:", r.get("status"), r.get("message")); sys.exit(1)
