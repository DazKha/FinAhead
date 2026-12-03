# VSLIM - Vietnamese Expense Tracker Chatbot

A full-stack Vietnamese expense tracking application with an AI-powered chatbot. Users can add, search, update, delete, and analyze expenses using natural language in Vietnamese.

> **Lightweight, CPU-first ML inference**
>
> VSLIM is designed to run entirely on CPU, including model loading and inference. It does not require a GPU, CUDA, or dedicated inference hardware. The model is suitable for weak shared CPUs such as the free CPU tier on Hugging Face Spaces, making it inexpensive to deploy and easy to reproduce.

## Architecture

```
┌─────────────┐      ┌──────────────┐      ┌─────────────────┐
│   Frontend  │─────▶│   Backend    │─────▶│   MongoDB Atlas │
│   (Vercel)  │      │   (Render)   │      │                 │
└─────────────┘      └──────┬───────┘      └─────────────────┘
                            │
                            ▼
                     ┌──────────────┐
                     │  ML Server   │
                     │  (HF Spaces) │
                     └──────────────┘
```

## Tech Stack

| Component | Technology | Deployment |
|-----------|-----------|------------|
| **Frontend** | React 19 + Vite + TypeScript + Recharts | Vercel |
| **Backend** | Express 5 + TypeScript + MongoDB Driver | Render (Docker) |
| **ML Server** | FastAPI + lightweight VSLIM heads + PhoBERT + PyTorch | Hugging Face Spaces Free CPU |
| **Database** | MongoDB Atlas (M0 Free Tier) | MongoDB Cloud |

## Project Structure

```
vslim-chatbot/
├── backend-app/          # Express.js REST API
│   ├── src/
│   │   ├── server.ts           # Entry point, route definitions
│   │   └── app/
│   │       ├── controller/     # Business logic (chat, expense)
│   │       ├── model/          # Data access (MongoDB, LLM)
│   │       ├── utils/          # Helpers (date/price parsers, sanitizers)
│   │       ├── middleware/     # CORS, request processing
│   │       └── globalClient/   # MongoDB connection, cache
│   ├── config.ts               # Environment configuration
│   ├── Dockerfile              # Multi-stage Docker build
│   └── package.json
│
├── frontend-app/         # React SPA
│   ├── src/
│   │   ├── App.tsx             # Router setup
│   │   ├── lib/
│   │   │   ├── api.ts          # HTTP client (fetch wrapper)
│   │   │   └── types.ts        # TypeScript interfaces
│   │   ├── pages/
│   │   │   ├── Home.tsx        # Calendar + statistics dashboard
│   │   │   ├── Chat.tsx        # AI chatbot interface
│   │   │   └── Record.tsx      # Manual expense form
│   │   └── styles.css          # Global styles
│   ├── vite.config.ts
│   └── package.json
│
├── server/               # ML Server (for Hugging Face Spaces)
│   ├── app.py                  # FastAPI endpoints
│   ├── model_def.py            # VSLIM model architecture
│   ├── predict.py              # Inference logic
│   ├── label_loader.py         # Intent/slot label mappings
│   ├── requirements.txt
│   └── data/vped/
│       ├── intent_label.txt    # 5 intents: add, update, delete, search, stat
│       └── slot_label.txt      # BIO slots: target_*, condition_*
│
└── vslim-server.ipynb    # Kaggle training notebook
```

## CPU-First Lightweight Design

The ML server is intentionally optimized for low-cost CPU deployment:

- **CPU-only execution**: the server forces `device = "cpu"` and works without CUDA or a GPU.
- **Free-tier compatible**: it is designed to run on Hugging Face Spaces' basic free CPU hardware.
- **Single-model process**: PhoBERT and the VSLIM heads are loaded once when the application starts, then reused for requests.
- **Small inference workload**: each request processes one short Vietnamese utterance with a maximum sequence length of 128 tokens.
- **No training at runtime**: training is performed separately; the Space only loads `model.pt` and performs inference.
- **No external inference API**: prediction happens locally inside the Space, avoiding paid model endpoints and network round trips.
- **Simple deployment**: the server requires Python, PyTorch, Transformers, and the model checkpoint. No GPU runtime or vector database is required.

### Runtime Behavior

At startup, the Space loads the tokenizer, PhoBERT encoder, VSLIM classification heads, label mappings, and `model.pt` into CPU memory. Each `/parse` request then performs one forward pass and returns intents and extracted entities.

This design prioritizes low operating cost and portability over maximum throughput. Cold starts can take longer because the model and tokenizer must be loaded on a shared CPU, but normal short requests run without any GPU dependency.

### Recommended Free-Tier Configuration

For the ML Space, use:

- **SDK**: Docker or Gradio, depending on availability
- **Hardware**: CPU Basic / Free tier
- **Device**: CPU
- **Maximum sequence length**: 128
- **API process**: one worker

The application should not be configured with multiple workers on a small free instance because each worker would load a separate copy of the model and increase memory usage.

## Features

### 1. AI Chatbot (Chat Page)
- **Natural language input**: Type Vietnamese sentences like "hôm nay ăn bún bò hết 50k"
- **Multi-intent detection**: Handles multiple operations in one sentence (e.g., add + delete + update)
- **Smart frame filling**: Extracts description, price, date, location from text
- **Context memory**: Remembers incomplete requests and asks for missing info
- **Category management**: Click to change expense category inline

### 2. Calendar Dashboard (Home Page)
- **Monthly calendar view**: Shows daily expense totals
- **Category statistics**: Pie chart breakdown by category (FOOD, TRANSPORT, etc.)
- **Transaction list**: Recent expenses with edit/delete actions
- **Day detail modal**: Click a day to see all transactions

### 3. Manual Entry (Record Page)
- **Form-based input**: Description, amount, date, category
- **Edit mode**: Update existing transactions
- **Validation**: Price must be positive, date required

## API Endpoints

### Backend (Render)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/v1/chat` | Process natural language utterance |
| `GET` | `/v1/expense/many` | List expenses (filter by user_id, date range) |
| `GET` | `/v1/expense/one/:id` | Get single expense |
| `POST` | `/v1/expense` | Create expenses (array) |
| `PUT` | `/v1/expense` | Update expenses (array) |
| `DELETE` | `/v1/expense` | Delete expenses (array of ids) |
| `GET` | `/v1/statistics` | Category statistics (filter by date range) |
| `GET` | `/health` | Health check |

### ML Server (Hugging Face Spaces)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/parse` | Parse Vietnamese utterance → intents + entities |
| `GET` | `/health` | Health check |

**Parse Response Format:**
```json
{
  "intents": ["add_expense", "delete_expense"],
  "entities": [
    {"key": "target_date", "text": "hôm nay", "intent": "add_expense"},
    {"key": "target_description", "text": "bún bò", "intent": "add_expense"},
    {"key": "target_price", "text": "50 k", "intent": "add_expense"},
    {"key": "condition_description", "text": "trà sữa", "intent": "delete_expense"},
    {"key": "condition_price", "text": "30 k", "intent": "delete_expense"}
  ]
}
```

## Model: VSLIM (Vietnamese Slot & Intent Model)

A multi-task model fine-tuned on PhoBERT (vinai/phobert-base-v2) for Vietnamese expense tracking:

| Task | Output | Description |
|------|--------|-------------|
| **Multi-Intent Classification** | 5 intents | add_expense, update_expense, delete_expense, search_expense, stat_expense |
| **Slot Filling (BIO)** | 16 slots | target_date, target_price, target_description, target_location, condition_* |
| **Token-Intent Classification** | 6 labels | Maps each token to its intent |
| **Tag-Intent Classification** | 6 labels | Biaffine scoring with intent attention |

### Slot Labels
- `target_*` — Fields to set (for add/update operations)
- `condition_*` — Fields to filter by (for search/delete/update operations)

## Environment Variables

### Backend (Render)

| Variable | Required | Example |
|----------|----------|---------|
| `MONGODB_ENDPOINT` | Yes | `mongodb+srv://user:pass@cluster.mongodb.net/VSLIM?retryWrites=true&w=majority` |
| `LLM_PARSE_URL` | Yes | `https://dazkha-phobert-multi-intent-classifier.hf.space/parse` |
| `ENV` | No | `PROD` (default: `DEV`) |
| `PORT` | No | Auto-set by Render |

### Frontend (Vercel)

| Variable | Required | Example |
|----------|----------|---------|
| `VITE_API_BASE` | Yes | `https://personal-expense-management-chatbot.onrender.com` |
| `VITE_USER_ID` | Yes | `68b3d1ae0be9bb8228499d9f` |

## Deployment

### 1. MongoDB Atlas

1. Create a free M0 cluster at [mongodb.com/cloud/atlas](https://mongodb.com/cloud/atlas)
2. Create a database user (username + password)
3. Add `0.0.0.0/0` to Network Access (IP Access List)
4. Copy the connection string

### 2. Backend → Render

1. Push code to GitHub
2. Create a **Web Service** on [render.com](https://render.com)
3. Connect the GitHub repo
4. Set **Root Directory**: `backend-app`
5. Runtime: **Docker**
6. Add environment variables (see table above)
7. Deploy

**Important**: The Dockerfile uses `node:18-slim` (not `alpine`) because Alpine's musl/OpenSSL has TLS incompatibility with MongoDB Atlas.

### 3. Frontend → Vercel

1. Push code to GitHub
2. Import project on [vercel.com](https://vercel.com)
3. Set **Root Directory**: `frontend-app`
4. Framework: Vite (auto-detected)
5. Add environment variables (see table above)
6. Deploy

### 4. ML Server → Hugging Face Spaces Free CPU

1. Create a Space at [huggingface.co/new-space](https://huggingface.co/new-space)
2. Select the free **CPU Basic** hardware
3. Use the Docker Space or Gradio Space configuration available to your account
4. Upload `model.pt` (trained weights from Kaggle)
5. Copy `app.py`, `model_def.py`, `predict.py`, `label_loader.py`, `requirements.txt`, and `data/` from `server/`
6. Keep the server on CPU and use one application worker
7. Push the files and wait for the model to load during the build/startup phase

The first request after a cold start may take longer than subsequent requests. This is expected on free shared CPU infrastructure and does not indicate that a GPU is required.

## Local Development

### Backend

```bash
cd backend-app

# Install dependencies
yarn install

# Create .env file
cp .env.example .env
# Edit .env with your values

# Run dev server (hot reload)
yarn dev

# Build for production
yarn build

# Start production
yarn start
```

### Frontend

```bash
cd frontend-app

# Install dependencies
npm install

# Create .env file
cp .env.example .env
# Edit .env with your values

# Run dev server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

### ML Server

```bash
cd server

# Install dependencies
pip install -r requirements.txt

# Download model.pt to this directory
# (from Kaggle: /kaggle/input/vslim-model/model.pt)

# Run server
uvicorn app:app --host 0.0.0.0 --port 7860
```

## Usage Examples

### Chatbot Commands

| Vietnamese Input | What It Does |
|-----------------|--------------|
| `hôm nay ăn bún bò hết 50k` | Add expense: 50k for bún bò today |
| `chi 100k đổ xăng ở quận 1 hôm qua` | Add expense: 100k gas in District 1 yesterday |
| `xóa tiền trà sữa 30k hôm qua` | Delete expense matching trà sữa 30k yesterday |
| `sửa tiền điện thành 500k` | Update electricity expense to 500k |
| `tìm chi tiêu ăn uống tuần này` | Search food expenses this week |
| `thống kê tháng này` | Show statistics for current month |
| `tổng chi tiêu tuần trước là bao nhiêu` | Show total expenses last week |

### Multi-Intent Examples

```
Input: "hôm nay tôi ăn bún bò hết 50k, xoá tiền trà sữa 30k hôm qua, sửa tiền điện thành 1 triệu rưỡi"

→ Adds: bún bò 50k today
→ Deletes: trà sữa 30k yesterday  
→ Updates: electricity to 1.5M
```

## Database Schema

### User Collection
```json
{
  "_id": ObjectId,
  "name": "string",
  "email": "string",
  "created_at": Date
}
```

### Expense Collection
```json
{
  "_id": ObjectId,
  "user_id": "string (references User._id)",
  "type": "expense | income",
  "description": "string",
  "price": "number",
  "category": "FOOD | APPLIANCES | TRANSPORT | HEALTH | BILLS | none",
  "paid_at": "Date",
  "created_at": "Date",
  "modified_at": "Date"
}
```

## License

MIT
