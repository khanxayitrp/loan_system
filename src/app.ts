// import { defaultOptions } from './../node_modules/yaml/index.d';
import dotenv from 'dotenv';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';

import { readdirSync } from 'fs';
import path from 'path';
import { initModels } from './models/init-models';
import { sequelize } from './config/db.config';
import helmet from 'helmet';
import { globalLimiter, authLimiter, heavyTaskLimiter } from './middlewares/rateLimiter';
import redisService from './services/redis.service';
import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import indexRoutes from './routes/index';
// app.ts (ด้านบนสุด)
import { errorHandler } from './middlewares/errorHandler'; // <-- Import middleware ของเรา
import { NotFoundError } from './utils/errors'; // <-- Import Error Class สำหรับทำ 404
dotenv.config();


// import authRoutes from './routes/auth.route';
// import employeeRoutes from './routes/employee.route';
// import userRoutes from './routes/user.route';


// Placeholder for JWT authentication middleware
const authenticateJWT = (req: Request, res: Response, next: NextFunction) => {
    // In a real application, this would verify the JWT token
    // For now, it just calls next()
    next();
};

class App {
    public app: express.Application;
    private corsOptions: cors.CorsOptions = {
        origin: ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000", "http://localhost:8000", 'http://192.168.101.118:5173', "https://loan.inseemicrofinances.com"], // Replace with your allowed origins
        methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "x-refresh-token", "Accept", "Origin", "X-Requested-With"],
        credentials: true,
        optionsSuccessStatus: 204
    };
    private swaggerOptions = {
        definition: {
            openapi: '3.0.0',
            info: {
                title: 'My Node App API',
                version: '1.0.0',
                description: 'API documentation for My Node App',
            },
            servers: [
                {
                    url: 'http://localhost:15520/api',
                    description: 'Development server',
                },
                {
                    url: 'http://192.168.100.139:15520/api', // 🟢 เพิ่ม IP วง LAN ของเครื่องเซิร์ฟเวอร์คุณเข้าไป
                    description: 'LAN Server'
                }
            ], components: {
                securitySchemes: {
                    bearerAuth: {
                        type: 'http',
                        scheme: 'bearer',
                        bearerFormat: 'JWT',
                    },
                },
            },
        },
        apis: [
            path.join(__dirname, './routes/*.ts'), // สำหรับตอนรันบน Mac (dev)
            path.join(__dirname, './routes/*.js')  // สำหรับตอนรันบน Server (production)
        ],
    };

    constructor() {
        this.app = express();
        this.middleware()
        this.routes();
    }

    private middleware(): void {
        this.app.use(cors(this.corsOptions));
        this.app.set('trust proxy', 1); // ✅ Fix express-rate-limit warning

        // ✅ ເພີ່ມ timeout middleware ກ່ອນ routes
        this.app.use((req, res, next) => {
            // ບໍ່ໃຊ້ timeout ສຳລັບ PDF generation
            if (req.path.includes('/pdf') || req.path.includes('/generate')) {
                req.socket.setTimeout(120000); // 120 ວິນາທີ
            } else {
                req.socket.setTimeout(30000); // 30 ວິນາທີ ສຳລັບ request ທົ່ວໄປ
            }
            next();
        });
        // ✅ Serve uploaded files publicly (e.g., /uploads/documents/xyz.pdf)
        this.app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

        this.app.use(this.requestLogger);

        // Capture raw JSON body only for external integrations so HMAC signatures
        // can be verified against the exact bytes the caller signed.
        this.app.use(express.json({
            limit: "50mb",
            verify: (req, _res, buf) => {
                const request = req as unknown as { originalUrl?: string; rawBody?: Buffer };
                if (request.originalUrl?.startsWith('/api/v1/integrations')) {
                    request.rawBody = Buffer.from(buf);
                }
            },
        }));
        this.app.use(express.urlencoded({ extended: true }));
        this.app.use(cookieParser());
        // this.app.use(bodyParser.json({ limit: '50mb' }));
        this.app.use(helmet({
            contentSecurityPolicy: false,
            crossOriginEmbedderPolicy: false,
            crossOriginResourcePolicy: false,
            hsts: false
        }));

        // ✅ ປັບ rate limiter ບໍ່ໃຫ້ block PDF requests
        // this.app.use((req, res, next) => {
        //     if (req.path.includes('/pdf') || req.path.includes('/generate')) {
        //         // ຂ້າມ rate limiter ສຳລັບ PDF generation
        //         heavyTaskLimiter(req, res, next);
        //     } else {
        //         globalLimiter(req, res, next);
        //     }
        // });
        // this.app.use(limiter);
    }

    private requestLogger(req: Request, res: Response, next: NextFunction): void {
        const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || req.connection?.remoteAddress;
        const path = req.originalUrl || req.url;
        console.log(`Incoming request from IP: \x1b[35m%s\x1b[0m \x1b[36m%s\x1b[0m`, `${ip}`, `${path}`);
        next();
    }

    private routes(): void {
        // Mount index route
        //  this.app.use('/api', indexRoutes);

        // // Mount authentication routes
        // this.app.use('/api/auth', authRoutes);
        // 1. ດັກໜ້າ Route ທີ່ກ່ຽວກັບ Login/Auth
        this.app.use('/api/auth/login', authLimiter);
        this.app.use('/api/auth/refresh', authLimiter);

        this.app.use('/api/pdf', heavyTaskLimiter);
        this.app.use('/api/generate', heavyTaskLimiter);

        // // Mount employee and user routes with JWT authentication placeholder
        // this.app.use('/api/employees', authenticateJWT, employeeRoutes);
        // this.app.use('/api/users', authenticateJWT, userRoutes);
        // Health check routes
        this.app.get('/api/health', async (req: Request, res: Response) => {
            try {
                // Check database connection
                await sequelize.authenticate();

                // Check Redis connection
                let redisStatus = 'disconnected';
                try {
                    if (redisService.isClientConnected()) {
                        // await redisService.ping();
                        redisStatus = 'connected';
                    }
                } catch (error) {
                    redisStatus = 'error';
                }

                res.status(200).json({
                    status: 'OK',
                    timestamp: new Date().toISOString(),
                    services: {
                        database: 'connected',
                        redis: redisStatus
                    }
                });
            } catch (error) {
                res.status(500).json({
                    status: 'ERROR',
                    timestamp: new Date().toISOString(),
                    error: error instanceof Error ? error.message : 'Unknown error'
                });
            }
        });

        // Redis test routes (for development/testing)
        this.app.get('/api/redis/test', async (req: Request, res: Response) => {
            try {
                const testKey = 'test:connection';
                const testValue = 'Redis is working!';

                // Test set
                await redisService.set(testKey, testValue, 60); // 60 seconds TTL

                // Test get
                const retrievedValue = await redisService.get(testKey);

                res.json({
                    success: true,
                    message: 'Redis test completed',
                    data: {
                        set: testValue,
                        get: retrievedValue,
                        match: testValue === retrievedValue
                    }
                });
            } catch (error) {
                res.status(500).json({
                    success: false,
                    message: 'Redis test failed',
                    error: error instanceof Error ? error.message : 'Unknown error'
                });
            }
        });



        // const routesPath = path.join(__dirname, "./routes");
        // readdirSync(routesPath).forEach((file) => {
        //     // if (file.endsWith(".ts") || file.endsWith(".js")) {

        //     const isTypeScriptFile = file.endsWith(".ts") && !file.endsWith(".d.ts");
        //     const isJavaScriptFile = file.endsWith(".js") && !file.includes(".d.ts");
        //     if (isJavaScriptFile || isTypeScriptFile) {
        //         try {
        //             const route = require(path.join(routesPath, file)).default;
        //             this.app.use('/api', route);
        //         } catch (err) {
        //             console.error(`❌ Failed to load route file: ${file}`, err);
        //         }
        //     }
        // });

        this.app.use('/api', globalLimiter, indexRoutes);

        // Swagger UI
        const specs = swaggerJsdoc(this.swaggerOptions);
        this.app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(specs));

        // Default API route
        this.app.get('/api', (req: Request, res: Response) => {
            res.json({
                message: 'Welcome to the API',
                version: '1.0.0',
                endpoints: {
                    health: '/api/health',
                    redisTest: '/api/redis/test'
                }
            });
        });

        // // 404 handler
        // this.app.use((req: Request, res: Response) => {
        //     res.status(404).json({
        //         success: false,
        //         message: `Route ${req.originalUrl} not found`
        //     });
        // });

        // // Global error handler
        // this.app.use((error: Error, req: Request, res: Response, next: NextFunction) => {
        //     console.error('Global error handler:', error);
        //     res.status(500).json({
        //         success: false,
        //         message: 'Internal server error',
        //         error: process.env.NODE_ENV === 'development' ? error.message : 'Something went wrong'
        //     });
        // });
        // ✅ 404 Handler แบบใหม่ (โยนเข้า Error Handler)
        this.app.use((req: Request, res: Response, next: NextFunction) => {
            // โยน NotFoundError ไปให้ Global Error Handler จัดการ
            next(new NotFoundError(`Route ${req.originalUrl} not found`));
        });

        // ✅ Global error handler ตัวใหม่ที่เราเขียนไว้! (ต้องอยู่ล่างสุดเสมอ)
        this.app.use(errorHandler);



    }
}

export default new App().app;