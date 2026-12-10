import nacl from "tweetnacl";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { workerMiddleware } from "../middleware";
import { TOTAL_DECIMALS, WORKER_JWT_SECRET } from "../config";
import { getNextTask, prismaClient } from "../db";
import { createSubmissionInput } from "../types";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { privateKey } from "../privateKey";
import { decode } from "bs58";

const connection = new Connection(process.env.RPC_URL ?? "");
const TOTAL_SUBMISSIONS = 100;
const router = Router();

router.post("/payout", workerMiddleware, async (req, res) => {
    // @ts-ignore
    const userId: string = req.userId;
    const worker = await prismaClient.worker.findFirst({
        where: { id: Number(userId) }
    })

    if (!worker) {
        return res.status(403).json({
            message: "User not found"
        })
    }

    if (!privateKey) {
        return res.status(400).json({
            message: "Payout wallet private key is not configured on the server."
        });
    }

    let keypair: Keypair;
    try {
        keypair = Keypair.fromSecretKey(decode(privateKey));
    } catch (e) {
        return res.status(400).json({
            message: "Invalid payout wallet private key on the server."
        });
    }

    const transaction = new Transaction().add(
        SystemProgram.transfer({
            fromPubkey: keypair.publicKey,
            toPubkey: new PublicKey(worker.address),
            lamports: 1000_000_000 * worker.pending_amount / TOTAL_DECIMALS,
        })
    );

    console.log(worker.address);

    // TODO: There's a double spending problem here
    // The user can request the withdrawal multiple times
    // Can u figure out a way to fix it?
    let signature = "";
    try {
        signature = await sendAndConfirmTransaction(
            connection,
            transaction,
            [keypair],
        );
    
     } catch(e) {
        return res.status(500).json({
            message: "Transaction failed"
        })
     }
    
    console.log(signature)

    // We should add a lock here
    await prismaClient.$transaction(async tx => {
        await tx.worker.update({
            where: {
                id: Number(userId)
            },
            data: {
                pending_amount: {
                    decrement: worker.pending_amount
                },
                locked_amount: {
                    increment: worker.pending_amount
                }
            }
        })

        await tx.payouts.create({
            data: {
                user_id: Number(userId),
                amount: worker.pending_amount,
                status: "Processing",
                signature: signature
            }
        })
    })

    res.json({
        message: "Processing payout",
        amount: worker.pending_amount
    })


})

router.get("/balance", workerMiddleware, async (req, res) => {
    // @ts-ignore
    const userId: string = req.userId;

    const worker = await prismaClient.worker.findFirst({
        where: {
            id: Number(userId)
        }
    })

    res.json({
        pendingAmount: worker?.pending_amount,
        lockedAmount: worker?.pending_amount,
    })
})


router.post("/submission", workerMiddleware, async (req, res) => {
    // @ts-ignore
    const userId = req.userId;
    const body = req.body;
    const parsedBody = createSubmissionInput.safeParse(body);

    if (parsedBody.success) {
        const task = await getNextTask(Number(userId));
        if (!task || task?.id !== Number(parsedBody.data.taskId)) {
            return res.status(411).json({
                message: "Incorrect task id"
            })
        }

        const amount = (Number(task.amount) / TOTAL_SUBMISSIONS).toString();

        const submission = await prismaClient.$transaction(async tx => {
            const submission = await tx.submission.create({
                data: {
                    option_id: Number(parsedBody.data.selection),
                    worker_id: userId,
                    task_id: Number(parsedBody.data.taskId),
                    amount: Number(amount)
                }
            })

            await tx.worker.update({
                where: {
                    id: userId,
                },
                data: {
                    pending_amount: {
                        increment: Number(amount)
                    }
                }
            })

            return submission;
        })

        const nextTask = await getNextTask(Number(userId));
        res.json({
            nextTask,
            amount
        })
        

    } else {
        res.status(411).json({
            message: "Incorrect inputs"
        })
            
    }

})

router.get("/nextTask", workerMiddleware, async (req, res) => {
    // @ts-ignore
    const userId: string = req.userId;

    const task = await getNextTask(Number(userId));

    if (!task) {
        res.status(411).json({   
            message: "No more tasks left for you to review"
        })
    } else {
        res.json({   
            task
        })
    }
})

router.post("/signin", async(req, res) => {
    try {
        const { publicKey, signature } = req.body;
        const message = new TextEncoder().encode("Sign into mechanical turks as a worker");

        let signatureBytes: Uint8Array;
        if (signature?.data) {
            signatureBytes = new Uint8Array(signature.data);
        } else if (Array.isArray(signature)) {
            signatureBytes = new Uint8Array(signature);
        } else {
            signatureBytes = new Uint8Array(Object.values(signature));
        }

        let result = false;
        try {
            result = nacl.sign.detached.verify(
                message,
                signatureBytes,
                new PublicKey(publicKey).toBytes(),
            );
        } catch (verifyErr) {
            console.error("Worker signature verification error:", verifyErr);
            return res.status(411).json({ message: "Invalid signature format" });
        }

        if (!result) {
            return res.status(411).json({
                message: "Incorrect signature"
            });
        }

        const existingUser = await prismaClient.worker.findFirst({
            where: {
                address: publicKey
            }
        });

        if (existingUser) {
            const token = jwt.sign({
                userId: existingUser.id
            }, WORKER_JWT_SECRET);

            res.json({
                token,
                amount: existingUser.pending_amount / TOTAL_DECIMALS
            });
        } else {
            const user = await prismaClient.worker.create({
                data: {
                    address: publicKey,
                    pending_amount: 0,
                    locked_amount: 0
                }
            });

            const token = jwt.sign({
                userId: user.id
            }, WORKER_JWT_SECRET);

            res.json({
                token,
                amount: 0
            });
        }
    } catch (e) {
        console.error("Worker signin error:", e);
        res.status(500).json({ message: "Internal server error" });
    }
});

export default router;