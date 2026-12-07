# FlashDrop — FOCCO (Fotos em Tempo Real)

Plataforma Web de fotos em tempo real desenvolvida para o **FOCCO — Formação de Células Cooperativas** por **NyxCipher Technology**, 100% funcional **Online e Offline** (zero dependências de CDNs externas ou pacotes npm).

## Recursos Principais

1. **Captura Dupla**
   - **Câmera Profissional (Hot Folder):** monitora automaticamente a pasta `hot-folder/` (ou qualquer pasta configurada no Admin) com verificação de estabilidade de escrita e validação de Magic Bytes para tethering DSLR/Mirrorless.
   - **Celular / Tablet / Webcam (`/capture`):** captura ao vivo pela câmera do navegador (troca de câmera frontal/traseira + timer 3s/5s) e fallback nativo (`capture="environment"`).
2. **Modo Híbrido Online + Offline**
   - Detecção automática do IP local da rede Wi-Fi (`os.networkInterfaces()`).
   - Alternância instantânea no Painel Admin entre **Modo Offline (Wi-Fi Local)** e **Modo Online (URL Pública)**.
   - Gerador de **QR Code 100% local/offline** em SVG (sem internet, sem CDNs).
3. **Tela Ao Vivo (`/live`)**
   - Exibição em tela cheia para telões, TVs e totens.
   - Atualização instantânea via Server-Sent Events (SSE) exibindo cada foto nova com QR Code exclusivo apontando para `/p/:id`.
4. **Galeria (`/gallery`) e Download com Captação de Leads (`/p/:id`)**
   - Galeria em tempo real com todas as fotos do evento.
   - Página `/p/:id` exige **Nome + WhatsApp** (validado no servidor) antes de liberar o download em alta resolução.
5. **Painel Admin (`/admin`) & Cibersegurança**
   - Autenticação protegida por **hash `scrypt` + salt aleatório**, **cookie de sessão `HttpOnly; SameSite=Strict`** e **rate limiting** contra força bruta.
   - Validação real de imagens por **Magic Bytes**, proteção contra XSS/CSRF/Clickjacking/CSV Injection, privacidade LGPD no canal SSE e **Row Level Security (RLS)** no Supabase.
   - Nenhuma senha fica salva no código-fonte: defina `ADMIN_PIN` via variável de ambiente (ou use o PIN aleatório gerado automaticamente no terminal na primeira execução local).

## Como Executar Localmente

Requer apenas **Node.js 18+** (não precisa rodar `npm install`):

```bash
ADMIN_PIN="SuaSenhaForteAqui" npm start
```

O servidor iniciará na porta `3000` (ou `PORT=8080 npm start`):

- **Início:** `http://<SEU_IP>:3000/`
- **Tela Ao Vivo:** `http://<SEU_IP>:3000/live`
- **Captura Mobile/Webcam:** `http://<SEU_IP>:3000/capture`
- **Galeria:** `http://<SEU_IP>:3000/gallery`
- **Painel Admin:** `http://<SEU_IP>:3000/admin`

## Deploy Gratuito na Nuvem (Render.com + Supabase)

1. Crie um projeto gratuito no **Supabase**, execute [supabase-setup.sql](supabase-setup.sql) no SQL Editor e copie `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`.
2. Conecte este repositório no **Render.com** via **New + → Blueprint** ([render.yaml](render.yaml)) e informe as variáveis secretas `ADMIN_PIN`, `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`.
3. *(Opcional — Câmera Profissional)* Para sincronizar a `hot-folder/` do notebook com o site na nuvem:
   ```bash
   node sync-hotfolder.js https://seu-site.onrender.com
   ```
