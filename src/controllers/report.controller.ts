import { Request, Response, NextFunction } from 'express';
import reportService from '../services/report.service';
import { BadRequestError } from '../utils/errors';

class ReportController {
    public async getDisbursedLoans(req: Request, res: Response, next: NextFunction) {
        try {
            // ຮັບຄ່າ Filter ຈາກ Query Parameters (ຖ້າມີ)
            const { startDate, endDate, search } = req.query;

            const filters = {
                startDate: startDate as string,
                endDate: endDate as string,
                search: search as string
            };

            const result = await reportService.getDisbursedLoansReport(filters);

            if (!result.success) {
                throw new BadRequestError(result.message);
            }

            return res.status(200).json(result);
        } catch (error) {
            next(error); // ສົ່ງ Error ໃຫ້ Global Error Handler
        }
    }
    // 🌟 ເພີ່ມ Method ສຳລັບ Portfolio Health Details
    public async getPortfolioHealthDetails(req: Request, res: Response, next: NextFunction) {
        try {
            // ຮັບ Params ທັງໝົດລວມເຖິງ Pagination
            const query = {
                startDate: req.query.startDate as string,
                endDate: req.query.endDate as string,
                search: req.query.search as string,
                dpdBucket: req.query.dpdBucket as string,
                page: req.query.page ? Number(req.query.page) : 1,
                limit: req.query.limit ? Number(req.query.limit) : 10
            };

            const result = await reportService.getPortfolioHealthDetails(query);

            if (!result.success) {
                throw new BadRequestError(result.message);
            }

            return res.status(200).json(result);
        } catch (error) {
            next(error);
        }
    }
}

export default new ReportController();