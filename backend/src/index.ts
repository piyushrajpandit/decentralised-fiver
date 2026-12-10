import express from "express";
import userRouter from "./routers/user";
import workerRouter from "./routers/worker";
import cors from "cors";

const app = express();

app.use(express.json({ limit: "50mb" }));
app.use(cors());

app.use("/v1/user", userRouter);
app.use("/v1/worker", workerRouter);

const PORT = process.env.PORT ?? 3003;
app.listen(PORT, () => {
    console.log(`Backend server running on port ${PORT}`);
});
