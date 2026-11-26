import { db } from '../models/init-models';
import { Op, QueryTypes } from 'sequelize';
import { logger } from '../utils/logger';

class ReportService {
    public async getDisbursedLoansReport(filters: { startDate?: string, endDate?: string, search?: string }) {
        try {
            const whereClause: any = {
                status: 'disbursed'
            };

            const now = new Date();
            let start = filters.startDate;
            let end = filters.endDate;

            if (!start || !end) {
                const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
                const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);

                const formatYMD = (date: Date) => {
                    const y = date.getFullYear();
                    const m = String(date.getMonth() + 1).padStart(2, '0');
                    const d = String(date.getDate()).padStart(2, '0');
                    return `${y}-${m}-${d}`;
                };

                start = start || formatYMD(firstDay);
                end = end || formatYMD(lastDay);
            }

            whereClause.approved_at = {
                [Op.between]: [
                    `${start} 00:00:00`,
                    `${end} 23:59:59`
                ]
            };

            const loans = await db.loan_applications.findAll({
                where: whereClause,
                include: [
                    // 🟢 1. Join Log ຄົນປະເມີນ (ຍັງຄົງເດີມ)
                    {
                        model: db.loan_approval_logs,
                        as: 'loan_approval_logs',
                        required: false,
                        where: { action: 'verified_basic' },
                        separate: true,
                        limit: 1,
                        order: [['performed_at', 'ASC']],
                        attributes: ['action', 'performed_at', 'performed_by'],
                        include: [
                            {
                                model: db.users,
                                as: 'performed_by_user',
                                attributes: ['id', 'username', 'full_name'],
                                required: false
                            }
                        ]
                    },
                    // 🟢 2. Join ລູກຄ້າ (ຍັງຄົງເດີມ)
                    {
                        model: db.customers,
                        as: 'customer',
                        required: false,
                        attributes: ['id', 'first_name', 'last_name', 'phone', 'address', 'date_of_birth'],
                        include: [
                            {
                                model: db.customer_work_info,
                                as: 'customer_work_infos',
                                required: false,
                                attributes: ['salary', 'duration_years']
                            }
                        ]
                    },
                    // 🟢 3. Join ສິນຄ້າ ແລະ ຊ້ອນ Join ຮ້ານຄ້າ (ແກ້ໄຂຈຸດນີ້)
                    {
                        model: db.products,
                        as: 'product',
                        required: false,
                        attributes: ['id', 'productType_id', 'product_name'],
                        include: [
                            // 👉 ຍ້າຍ partners ເຂົ້າາມາໄວ້ໃນ include ຂອງ products!
                            {
                                model: db.partners,
                                as: 'partner', // ⚠️ ກວດເບິ່ງໃນ init-models ຖ້າ Error ໃຫ້ປ່ຽນຕາມທີ່ປະກາດໄວ້ໃນນັ້ນ
                                attributes: ['shop_name'],
                                required: false
                            }
                        ]
                    },
                    // 🟢 4. Join ອື່ນໆ (ຍັງຄົງເດີມ)
                    {
                        model: db.users,
                        as: 'requester',
                        attributes: ['id', 'username', 'full_name'],
                        required: false
                    },
                    {
                        model: db.users,
                        as: 'approver',
                        attributes: ['id', 'username', 'full_name'],
                        required: false
                    },
                    {
                        model: db.repayments,
                        as: 'repayments',
                        attributes: ['installment_no', 'due_date'],
                        required: false,
                        where: { installment_no: 1 },
                        limit: 1
                    },
                    {
                        model: db.loan_contract,
                        as: 'loan_contracts',
                        required: false,
                        attributes: ['loan_contract_number', 'cus_sex']
                    }
                ],
                order: [['approved_at', 'DESC']]
            });

            return {
                success: true,
                message: 'ດຶງຂໍ້ມູນລາຍງານສຳເລັດ',
                data: loans,
                meta: { date_range: { start, end } }
            };
        } catch (error: any) {
            console.error('❌ Error in getDisbursedLoansReport:', error);
            logger.error('Error in getDisbursedLoansReport:', error);
            throw new Error(`ບໍ່ສາມາດດຶງຂໍ້ມູນລາຍງານໄດ້: ${error.message}`);
        }
    }
    // 🌟 ເພີ່ມເຂົ້າໃນ ReportService.ts
    public async getPortfolioHealthDetails(query: any) {
        try {
            const { dpdBucket, search, startDate, endDate, page = 1, limit = 10 } = query;
            const offset = (Number(page) - 1) * Number(limit);

            let havingCondition = '>= 0';
            if (dpdBucket === 'current') havingCondition = '= 0';
            else if (dpdBucket === '1-30') havingCondition = 'BETWEEN 1 AND 30';
            else if (dpdBucket === '31-90') havingCondition = 'BETWEEN 31 AND 90';
            else if (dpdBucket === 'npl') havingCondition = '> 90';

            let searchFilter = '';
            if (search) {
                // ປ້ອງກັນ SQL Injection ເບື້ອງຕົ້ນ
                const s = db.sequelize.escape(`%${search}%`);
                searchFilter = `AND (la.id LIKE ${s} OR c.first_name LIKE ${s} OR c.last_name LIKE ${s} OR c.phone LIKE ${s})`;
            }

            // 🌟 ໃຊ້ Raw SQL ເພື່ອເຮັດ Window Function COUNT(*) ສຳລັບ Pagination ທີ່ໄວທີ່ສຸດ
            // 🌟 ໃຊ້ Raw SQL ເພື່ອເຮັດ Window Function COUNT(*) ສຳລັບ Pagination ທີ່ໄວທີ່ສຸດ
            const sqlQuery = `
                SELECT 
                    la.id as application_id,
                    la.approved_at as disbursed_at,
                    (la.total_amount - la.down_payment) as approved_amount,
                    c.first_name, c.last_name, c.phone,
                    CONCAT(c.first_name, ' ', IFNULL(c.last_name, '')) as customer_name,
                    lc.loan_contract_number as contract_number,
                    
                    COALESCE(MAX(
                        CASE 
                            WHEN r.due_date < CURDATE() AND r.payment_status IN ('unpaid', 'partial', 'overdue') 
                            THEN DATEDIFF(CURDATE(), r.due_date) 
                            ELSE 0 
                        END
                    ), 0) as max_dpd,

                    -- 🌟 แกัไขที่นี่: ใช้ principal_amount หักลบด้วย paid_principal (ถ้ามี) แทนการรวม remaining_principal
                    SUM(
                        CASE 
                            WHEN r.payment_status IN ('unpaid', 'partial', 'overdue') 
                            THEN (r.principal_amount - COALESCE(r.paid_principal, 0))
                            ELSE 0 
                        END
                    ) as outstanding_principal,

                    COUNT(*) OVER() as total_records

                FROM loan_applications la
                INNER JOIN repayment_schedules rs ON la.id = rs.application_id AND rs.status = 'approved'
                LEFT JOIN repayments r ON rs.id = r.schedule_id
                LEFT JOIN customers c ON la.customer_id = c.id
                LEFT JOIN loan_contract lc ON la.id = lc.loan_id
                
                WHERE la.status IN ('disbursed', 'overdue')
                ${searchFilter}
                
                GROUP BY la.id, c.id, lc.id
                HAVING max_dpd ${havingCondition}
                
                ORDER BY max_dpd DESC, disbursed_at DESC
                LIMIT :limit OFFSET :offset;
            `;

            const results: any[] = await db.sequelize.query(sqlQuery, {
                replacements: { limit: Number(limit), offset: Number(offset) },
                type: QueryTypes.SELECT
            });

            const total = results.length > 0 ? Number(results[0].total_records) : 0;

            return {
                success: true,
                message: 'ດຶງລາຍລະອຽດພອດສິນເຊື່ອສຳເລັດ', // 🌟 Add the missing message property here
                data: results.map(r => { delete r.total_records; return r; }),
                meta: { total, page: Number(page), limit: Number(limit) }
            };
        } catch (error: any) {
            console.error('❌ Error in getPortfolioHealthDetails:', error);
            throw new Error(`ບໍ່ສາມາດດຶງລາຍລະອຽດພອດສິນເຊື່ອໄດ້: ${error.message}`);
        }
    }
}

export default new ReportService();

