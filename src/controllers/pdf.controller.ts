import { Request, Response } from 'express';
import puppeteer from 'puppeteer';
import path from 'path';
import fs from 'fs';
import handlebars from 'handlebars';
import redisService from '../services/redis.service'; // 🟢 1. Import Redis
import { db } from '../models/init-models'; // 🟢 2. Import DB Models
import { generatePdfBufferFromData } from '../services/pdf.service';
import {
    formatDate, formatCurrency, formatCurrencyV2, mapGender,
    mapMaritalStatus, mapResidenceStatus, getProductTypeName, fulladdress
} from '../utils/formatters';
import locationsData from '../utils/locations.json';

export const generateLoanPDF = async (req: Request, res: Response) => {
    let browser = null;

    try {
        const { formData, loanId } = req.body;
        console.log('✅ formData received for PDF generation:', formData);

        // =========================================================
        // 🟢 1. Check Redis Cache ກ່ອນສ້າງໃໝ່
        // =========================================================
        if (loanId) {
            const cacheKey = `cache:pdf:loan-form:${loanId}`;
            const cachedPdfBase64 = await redisService.get(cacheKey);

            if (cachedPdfBase64) {
                console.log(`[PDF] 🚀 Serving Loan Form PDF from Redis Cache for loan: ${loanId} (0 CPU usage!)`);
                const pdfBuffer = Buffer.from(cachedPdfBase64, 'base64');
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename="loan-${loanId}.pdf"`);
                return res.send(pdfBuffer);
            }
        }
        // =========================================================

        console.log('📄 Generating PDF for loan:', loanId);

        // ✅ 2. ອ່ານ HTML Template
        const templatePath = path.join(__dirname, '../templates/loan-form-template.html');
        const templateSource = fs.readFileSync(templatePath, 'utf-8');

        // =========================================================
        // 🟢 3. ອ່ານຮູບພາບ Header ແລະ Footer ເປັນ Base64
        // =========================================================
        const headerPath = path.resolve(__dirname, '../../public/image/latter head Insee1.png');
        const headerBase64 = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'base64') : '';
        const headerDataUri = headerBase64 ? `data:image/png;base64,${headerBase64}` : '';
        if (!fs.existsSync(headerPath)) console.error('❌ Header image not found at:', headerPath);

        const footerPath = path.resolve(__dirname, '../../public/image/footer.png');
        const footerBase64 = fs.existsSync(footerPath) ? fs.readFileSync(footerPath, 'base64') : '';
        const footerDataUri = footerBase64 ? `data:image/png;base64,${footerBase64}` : '';
        if (!fs.existsSync(footerPath)) console.error('❌ Footer image not found at:', footerPath);

        // ✅ 4. ຈັດການ Path ຂອງ Font
        const fontPath = path.resolve(__dirname, '../assets/fonts/phetsarath_ot.ttf');
        const fontBase64 = fs.existsSync(fontPath) ? fs.readFileSync(fontPath, 'base64') : '';
        const fontUrl = fontBase64 ? `data:font/ttf;charset=utf-8;base64,${fontBase64}` : '';
        if (!fs.existsSync(fontPath)) console.error('❌ Font file not found at:', fontPath);

        // ✅ 5. ແທນທີ່ Placeholder ຂອງ Font
        let htmlContent = templateSource;
        htmlContent = htmlContent.replace('{{fontPath}}', fontUrl);

        // ✅ 6. Compile Template
        const templateCompiled = handlebars.compile(htmlContent);

        const pType = formData.product?.type || '';

        // =========================================================
        // 🟢 HELPER: ປ້ອງກັນຄ່າ undefined ຫຼື null
        // =========================================================
        const getVal = (val: any, defaultStr = '________________') => {
            if (val === null || val === undefined || val === '' || String(val).trim().toLowerCase() === 'undefined') {
                return defaultStr;
            }
            return val;
        };

        // =========================================================
        // 🟢 HELPER: ແຍກທີ່ຢູ່ຈາກ String
        // =========================================================
        const parseAddress = (addressStr: string | null | undefined) => {
            const defAddr = { village: '', district: '', province: '' };
            if (!addressStr || String(addressStr).trim().toLowerCase() === 'undefined') return defAddr;

            const clean = (p: string) => {
                if (!p) return '';
                const trimmed = p.trim();
                return trimmed.toLowerCase() === 'undefined' ? '' : trimmed;
            };

            if (addressStr.includes(',')) {
                const parts = addressStr.split(',').map(clean);
                return { village: parts[0] || '', district: parts[1] || '', province: parts[2] || '' };
            } else {
                const parts = addressStr.split(' ').map(clean).filter(Boolean);
                if (parts.length >= 3) {
                    return { province: parts.pop() || '', district: parts.pop() || '', village: parts.join(' ') };
                }
                return { village: clean(addressStr), district: '', province: '' };
            }
        };

        // =========================================================
        // 🟢 HELPER: ແກ້ໄຂແລ້ວ: ດຶງບ້ານກົງໆ ແລະ ແປງເມືອງ/ແຂວງຈາກ ID
        // =========================================================
        const resolveAddress = (addressField: any, districtId: any, provinceId: any) => {
            // 1. ບ້ານ: ດຶງຈາກ village ກົງໆເລີຍ ປ້ອງກັນ [object Object]
            const exactVillage = typeof addressField === 'string' ? addressField : (addressField?.village || '');

            // 2. ເມືອງ/ແຂວງ: ໃຊ້ fulladdress ແປງຈາກ ID
            let fullStr = '';
            if (typeof fulladdress === 'function') {
                // ສົ່ງ exactVillage ທີ່ເປັນ String ແນ່ນອນເຂົ້າໄປ
                fullStr = fulladdress(exactVillage, districtId, provinceId);
            }

            const parsed = parseAddress(fullStr);

            return {
                village: exactVillage, // 👈 ເອົາບ້ານຕາມ village ໂດຍຕົງ
                district: parsed.district || addressField?.district || addressField?.district_name || '',
                province: parsed.province || addressField?.province || addressField?.province_name || ''
            };
        };

        // 🟢 ສະກັດທີ່ຢູ່ຂອງແຕ່ລະພາກສ່ວນ
        const cusAddr = resolveAddress(
            formData.customer?.address,
            formData.customer?.address?.district_id || formData.customer?.district_id,
            formData.customer?.address?.province_id || formData.customer?.province_id
        );

        const workAddr = resolveAddress(
            formData.work?.address,
            formData.work?.address?.district_id || formData.work?.district_id,
            formData.work?.address?.province_id || formData.work?.province_id
        );

        const guaAddr = resolveAddress(
            formData.guarantor?.address,
            formData.guarantor?.address?.district_id || formData.guarantor?.district_id,
            formData.guarantor?.address?.province_id || formData.guarantor?.province_id
        );

        const guaWorkAddr = resolveAddress(
            formData.guarantorWork?.address,
            formData.guarantorWork?.address?.district_id || formData.guarantorWork?.district_id,
            formData.guarantorWork?.address?.province_id || formData.guarantorWork?.province_id
        );

        // ✅ 7. ກຽມ Data ເຂົ້າ Template
        const data = {
            headerImagePath: headerDataUri,
            footerImagePath: footerDataUri,

            onlineChecked: 'checked',
            offlineChecked: '',
            goldChecked: pType.includes('ຄຳ') ? 'checked' : '',
            generalChecked: pType.includes('ທົ່ວໄປ') ? 'checked' : '',
            motorcycleChecked: (pType.includes('ລົດ') || pType.includes('ລົດຈັກ')) ? 'checked' : '',

            customer: {
                fullname: getVal(formData.customer?.fullname),
                dob: getVal(formatDate(formData.customer?.dob)),
                age: getVal(formData.customer?.age, '___'),
                occupation: getVal(formData.customer?.occupation),
                phone: getVal(formData.customer?.phone),
                address: {
                    village: getVal(cusAddr.village, '____________'),
                    district: getVal(cusAddr.district, '____________'),
                    province: getVal(cusAddr.province, '____________')
                },
                idCard: getVal(formData.customer?.idCard),
                censusNo: getVal(formData.customer?.censusBook),
                unit: getVal(formData.customer?.unit, '______'),
                issuePlace: getVal(formData.customer?.censusAuthorizeBy || formData.customer?.idCardPlace),
                issueDate: getVal(formatDate(formData.customer?.idCardIssueDate))
            },

            work: {
                companyName: getVal(formData.work?.companyName),
                address: {
                    village: getVal(workAddr.village, '____________'),
                    district: getVal(workAddr.district, '____________'),
                    province: getVal(workAddr.province, '____________')
                },
                phone: getVal(formData.work?.phone),
                businessType: getVal(formData.work?.businessType),
                businessDetail: getVal(formData.work?.businessDetail),
                durationMonths: getVal(formData.work?.workMonths, '___'),
                durationYears: getVal(formData.work?.workYears, '___'),
                department: getVal(formData.work?.department),
                position: getVal(formData.work?.position),
                salary: getVal(formatCurrency(formData.work?.salary))
            },

            product: {
                type: getVal(formData.product?.type || formData.product?.type_name || formData.product?.productType?.type_name),
                brand: getVal(formData.product?.brand),
                model: getVal(formData.product?.model),
                price: getVal(formatCurrency(formData.product?.price)),
                downPayment: getVal(formatCurrency(formData.product?.downPayment)),
                approvedAmount: getVal(formatCurrency(formData.product?.approvedAmount)),
                loanTerm: getVal(formData.product?.loanTerm, '___'),
                interestRate: getVal(formData.product?.interestRate, '___'),
                totalInterest: getVal(formatCurrency(formData.product?.totalInterest)),
                fee: getVal(formatCurrency(formData.product?.fee)),
                firstInstallment: getVal(formatCurrency(formData.product?.firstInstallment)),
                monthlyPayment: getVal(formatCurrency(formData.product?.monthlyPayment)),
                paymentDay: getVal(formData.product?.paymentDay, '___'),
                store: getVal(formData.shop?.name || formData.product?.store, '________________________________________________________')
            },

            hasGuarantor: formData.hasGuarantor || formData.hasReference,
            guarantorChecked: formData.hasGuarantor ? 'checked' : '',
            referenceChecked: formData.hasReference ? 'checked' : '',

            guarantor: {
                name: getVal(formData.guarantor?.fullname),
                dob: getVal(formatDate(formData.guarantor?.dob)),
                age: getVal(formData.guarantor?.age, '___'),
                occupation: getVal(formData.guarantor?.occupation),
                phone: getVal(formData.guarantor?.phone),
                address: {
                    village: getVal(guaAddr.village, '____________'),
                    district: getVal(guaAddr.district, '____________'),
                    province: getVal(guaAddr.province, '____________')
                },
                idCard: getVal(formData.guarantor?.idCard),

                parentChecked: formData.guarantor?.relationship === 'ພໍ່' || formData.guarantor?.relationship === 'ແມ່' ? 'checked' : '',
                spouseChecked: formData.guarantor?.relationship === 'ຜົວ' || formData.guarantor?.relationship === 'ເມຍ' ? 'checked' : '',
                otherChecked: (formData.guarantor?.relationship && !['ພໍ່', 'ແມ່', 'ຜົວ', 'ເມຍ'].includes(formData.guarantor?.relationship)) ? 'checked' : '',
                relationshipOther: (!['ພໍ່', 'ແມ່', 'ຜົວ', 'ເມຍ'].includes(formData.guarantor?.relationship)) ? formData.guarantor?.relationship : '',

                work: {
                    companyName: getVal(formData.guarantorWork?.companyName),
                    address: {
                        village: getVal(guaWorkAddr.village, '____________'),
                        district: getVal(guaWorkAddr.district, '____________'),
                        province: getVal(guaWorkAddr.province, '____________')
                    },
                    position: getVal(formData.guarantorWork?.position),
                    phone: getVal(formData.guarantorWork?.phone),
                    salary: getVal(formatCurrency(formData.guarantorWork?.salary))
                }
            },
            signatures: {
                borrowerDate: getVal(formatDate(formData.signatures?.borrowerDate)),
                guarantorDate: getVal(formatDate(formData.signatures?.guarantorDate)),
                staffDate: getVal(formatDate(formData.signatures?.staffDate))
            }
        };

        const html = templateCompiled(data);

        // ✅ 8. Launch Puppeteer
        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--font-render-hinting=none',
                '--disable-web-security',
                '--allow-file-access-from-files',
                '--allow-file-access',
                '--lang=lo-LA,en-US'
            ]
        });

        const page = await browser.newPage();
        await page.setViewport({ width: 1200, height: 800 });
        await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 30000 });

        // 🟢 ບັງຄັບລໍຖ້າ Font ແລະ ຮູບພາບ
        await page.evaluateHandle('document.fonts.ready');
        await new Promise(resolve => setTimeout(resolve, 1000));

        // ✅ 9. Generate PDF
        const rawPdf = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '0', bottom: '0', left: '0', right: '0' },
            displayHeaderFooter: false,
            preferCSSPageSize: true
        });

        const pdfBuffer = Buffer.from(rawPdf);

        console.log('✅ PDF generated successfully');

        // =========================================================
        // 🟢 10. Save to Redis
        // =========================================================
        if (loanId) {
            const cacheKey = `cache:pdf:loan-form:${loanId}`;
            await redisService.set(cacheKey, pdfBuffer.toString('base64'), 900);
        }

        // ✅ 11. Send PDF
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="loan-${loanId || 'draft'}.pdf"`);
        res.send(pdfBuffer);

    } catch (error: any) {
        console.error('❌ PDF Generation Error:', error);
        res.status(500).json({ success: false, message: 'Failed to generate PDF', error: error.message });
    } finally {
        if (browser) await browser.close();
    }
};

export const getCustomerLoanContractPDF = async (req: Request, res: Response) => {
    try {
        const contractId = parseInt(req.params.contractId, 10);
        const loanId = parseInt(req.params.application_id, 10);

        if (!contractId || !loanId) {
            return res.status(400).json({ success: false, message: 'Missing contractId or loanId' });
        }

        // 1. Check Redis Cache
        const cacheKey = `cache:pdf:contract:${contractId}`;
        const cachedPdfBase64 = await redisService.get(cacheKey);

        if (cachedPdfBase64) {
            console.log(`[PDF] 🚀 Serving from Redis Cache for Contract ID: ${contractId}`);
            const pdfBuffer = Buffer.from(cachedPdfBase64, 'base64');
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="loan-contract-${contractId}.pdf"`);
            return res.send(pdfBuffer);
        }

        // 2. Fetch Data from Database
        // สมมติใช้ ORM ดึงข้อมูลจากตาราง loan_contract
        const contractDataFromDB = await db.loan_contract.findOne({
            where: { id: contractId, loan_id: loanId },
            include: [
                { model: db.product_types, as: 'producttype', attributes: ['id', 'type_name'] },
            ],
            raw: true, nest: true
        });

        if (!contractDataFromDB) {
            return res.status(404).json({ success: false, message: 'Contract not found' });
        }

        const dbData = contractDataFromDB;
        const contractDateObj = dbData.created_at ? new Date(dbData.created_at) : new Date();

        // 3. Mapping Data (ใช้ Helper ของคุณ)
        const templateData = {
            // -- ข้อมูลสัญญา --
            contractNumber: dbData.loan_contract_number || '________________',
            contractDay: String(contractDateObj.getDate()).padStart(2, '0'),
            contractMonth: String(contractDateObj.getMonth() + 1).padStart(2, '0'),
            contractYear: String(contractDateObj.getFullYear()),

            // -- ประเภทสินค้า (สมมติ DB เก็บ 1=Gold, 2=General, 3=Motorcycle) --
            checkGold: dbData.producttype_id === 1 ? 'checked' : '',
            checkGeneral: dbData.producttype_id === 2 ? 'checked' : '',
            checkMotorcycle: dbData.producttype_id === 3 ? 'checked' : '',

            // -- ข้อมูลลูกค้า --
            cusName: dbData.cus_full_name || '________________',
            cusDob: formatDate(dbData.cus_date_of_birth),
            cusPhone: dbData.cus_phone || '________________',
            cusGender: mapGender(dbData.cus_sex),
            cusMarital: mapMaritalStatus(dbData.cus_marital_status),
            cusOccupation: dbData.cus_occupation || '________________',
            cusIdCard: dbData.cus_id_pass_number || '________________',
            cusIdIssueDate: formatDate(dbData.cus_id_pass_date_start),
            cusIdExpiredDate: formatDate(dbData.cus_id_pass_date_expired),
            cusCensus: dbData.cus_census_number || '________________',
            cusIssuePlace: dbData.cus_census_authorize_by || '________________',
            cusHouseNo: dbData.cus_house_number || '_____',
            cusUnit: dbData.cus_unit ? String(dbData.cus_unit) : '_____',
            cusVillage: dbData.cus_address || '________________',
            cusLivedYears: dbData.cus_lived_year ? String(dbData.cus_lived_year) : '___',
            cusLiveWith: dbData.cus_lived_with || '________________',
            cusResStatus: mapResidenceStatus(dbData.cus_lived_situation), // ใช้ Helper ของคุณ

            // -- ข้อมูลที่ทำงานลูกค้า --
            workName: dbData.cus_company_name || '________________',
            workType: dbData.cus_company_businessType || '________________',
            workVillage: dbData.cus_company_location || '________________',
            workYears: dbData.cus_company_workYear ? String(dbData.cus_company_workYear) : '___',
            workPosition: dbData.cus_position || '________________',
            workSalary: formatCurrency(dbData.cus_income), // ใช้ Helper ของคุณ
            workSalaryDay: dbData.cus_payroll_date || '___',
            workTotalEmp: dbData.cus_company_emp_number ? String(dbData.cus_company_emp_number) : '___',
            workOtherIncome: formatCurrency(dbData.cus_income_other),
            workOtherSource: dbData.cus_income_other_source || '________________',

            // -- ข้อมูลสินเชื่อและสินค้า --
            prodDesc: dbData.product_detail || '________________',
            prodType: getProductTypeName(dbData.producttype?.type_name), // ใช้ Helper ของคุณ
            prodBrand: dbData.product_brand || '________________',
            prodModel: dbData.product_model || '________________',
            prodPrice: formatCurrency(dbData.product_price),
            prodDown: formatCurrency(dbData.product_down_payment),
            prodApprove: formatCurrency(dbData.total_amount),
            prodInterest: dbData.interest_rate_at_apply ? String(dbData.interest_rate_at_apply) : '___',
            prodTerm: dbData.loan_period ? String(dbData.loan_period) : '___',
            prodTotalInt: formatCurrency(dbData.total_interest),
            prodFee: formatCurrency(dbData.fee),
            prodMonthly: formatCurrency(dbData.monthly_pay),
            prodFirstInst: formatCurrency(dbData.first_installment_amount),
            prodPayDay: dbData.payment_day ? String(dbData.payment_day) : '___',

            // -- ข้อมูลรถจักรยานยนต์ --
            isMotorcycle: dbData.producttype_id === 3,
            motorId: dbData.motor_id || '________________',
            motorColor: dbData.motor_color || '________________',
            tankNum: dbData.tank_number || '________________',
            motorWarranty: dbData.motor_warranty ? String(dbData.motor_warranty) : '___',

            // -- ข้อมูลร้านค้า --
            shopBranch: dbData.shop_branch || '________________',
            shopCode: dbData.shop_id || '________________',

            // -- ผู้ค้ำประกัน (Guarantor / Reference) --
            hasGuarantor: !!dbData.ref_name,
            checkGuarantor: !!dbData.ref_name ? 'checked' : '',

            guaName: dbData.ref_name || '________________',
            guaDob: formatDate(dbData.ref_date_of_birth),
            guaPhone: dbData.ref_phone || '________________',
            guaGender: mapGender(dbData.ref_sex),
            guaMarital: mapMaritalStatus(dbData.ref_marital_status),
            guaOccupation: dbData.ref_occupation || '________________',
            guaRelation: dbData.ref_relationship || '________________',
            guaIdCard: dbData.ref_id_pass_number || '________________',
            guaIdIssueDate: formatDate(dbData.ref_id_pass_date_start),
            guaIdExpiredDate: formatDate(dbData.ref_id_pass_date_expired),
            guaCensus: dbData.ref_census_number || '________________',
            guaCensusIssue: formatDate(dbData.ref_census_created),
            guaIssuePlace: dbData.ref_census_authorize_by || '________________',
            guaHouseNo: dbData.ref_house_number || '_____',
            guaUnit: dbData.ref_unit ? String(dbData.ref_unit) : '_____',
            guaVillage: dbData.ref_address || '________________',
            guaLivedYears: dbData.ref_lived_year ? String(dbData.ref_lived_year) : '___',
            guaLiveWith: dbData.ref_lived_with || '________________',
            guaResStatus: mapResidenceStatus(dbData.ref_lived_situation),

            // -- ข้อมูลที่ทำงานผู้ค้ำประกัน --
            guaWorkName: dbData.ref_company_name || '________________',
            guaWorkType: dbData.ref_company_businessType || '________________',
            guaWorkVillage: dbData.ref_company_location || '________________',
            guaWorkYears: dbData.ref_company_workYear ? String(dbData.ref_company_workYear) : '___',
            guaWorkPos: dbData.ref_position || '________________',
            guaWorkSalary: formatCurrency(dbData.ref_income),
            guaWorkSalaryDay: dbData.ref_payroll_date || '___',
            guaWorkTotalEmp: dbData.ref_company_emp_number ? String(dbData.ref_company_emp_number) : '___',
            guaWorkOtherInc: formatCurrency(dbData.ref_income_other),
            guaWorkOtherSource: dbData.ref_income_other_source || '________________',
        };

        // 4. Generate PDF
        const pdfBuffer = await generatePdfBufferFromData(templateData);

        // 5. Cache & Send Response
        await redisService.set(cacheKey, pdfBuffer.toString('base64'), 900);

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="loan-contract-${contractId}.pdf"`);
        res.send(pdfBuffer);

    } catch (error: any) {
        console.error('❌ Database Contract PDF Generation Error:', error);
        res.status(500).json({ success: false, message: 'Failed to generate DB PDF', error: error.message });
    }
};

export const generateLoanContractPDF = async (req: Request, res: Response) => {
    let browser = null;

    try {
        const { formData, contractId } = req.body;

        console.log('✅ formData received for Contract PDF generation:', formData);
        console.log('✅ contractId:', contractId);

        // =========================================================
        // 🟢 1. Check Redis Cache ก่อนสร้างใหม่
        // =========================================================
        if (contractId) {
            const cacheKey = `cache:pdf:contract:${contractId}`;
            const cachedPdfBase64 = await redisService.get(cacheKey);

            if (cachedPdfBase64) {
                console.log(`[PDF] 🚀 Serving Contract PDF from Redis Cache for ID: ${contractId}`);
                const pdfBuffer = Buffer.from(cachedPdfBase64, 'base64');
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename="loan-contract-${contractId}.pdf"`);
                return res.send(pdfBuffer);
            }
        }
        // =========================================================

        console.log('📄 Generating Contract PDF for ID:', contractId);

        const templatePath = path.join(__dirname, '../templates/loan-contract-template.html');
        if (!fs.existsSync(templatePath)) throw new Error(`Template file not found at: ${templatePath}`);
        const templateSource = fs.readFileSync(templatePath, 'utf-8');

        // const logoPath = path.resolve(__dirname, '../../public/image/LOGO INSEE.png');
        // const logoBase64 = fs.existsSync(logoPath) ? fs.readFileSync(logoPath, 'base64') : '';
        // const logoDataUri = logoBase64 ? `data:image/png;base64,${logoBase64}` : '';

        // 🟢 1. ອ່ານຮູບພາບ Header ແລະ Footer ເປັນ Base64
        const headerPath = path.resolve(__dirname, '../../public/image/latter head Insee1.png');
        const headerBase64 = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'base64') : '';
        const headerDataUri = headerBase64 ? `data:image/png;base64,${headerBase64}` : '';

        const footerPath = path.resolve(__dirname, '../../public/image/footer.png');
        const footerBase64 = fs.existsSync(footerPath) ? fs.readFileSync(footerPath, 'base64') : '';
        const footerDataUri = footerBase64 ? `data:image/png;base64,${footerBase64}` : '';
        // const fontPath = path.resolve(__dirname, '../assets/fonts/Phetsarath_OT.ttf');
        const fontPath = path.resolve(__dirname, '../assets/fonts/phetsarath_ot.ttf');
        // const fontUrl = `file://${fontPath.replace(/\\/g, '/').replace(/ /g, '%20')}`;
        // 🟢 ອ່ານໄຟລ໌ Font ເປັນ Base64 ຖ້າໄຟລ໌ມີຢູ່ຈິງ
        const fontBase64 = fs.existsSync(fontPath) ? fs.readFileSync(fontPath, 'base64') : '';
        // 🟢 ສ້າງ Data URI ສຳລັບ Font
        const fontUrl = fontBase64 ? `data:font/ttf;charset=utf-8;base64,${fontBase64}` : '';

        let htmlContent = templateSource;
        // htmlContent = htmlContent.replace('{{logoPath}}', logoDataUri);
        htmlContent = htmlContent.replace('{{fontPath}}', fontUrl);
        const templateCompiled = handlebars.compile(htmlContent);
        const customer = formData?.customer || {};
        const workInfo = formData?.work || customer?.work?.[0] || {};
        const guarantor = formData?.guarantor || null;
        const guarantorWork = formData?.guarantorWork || guarantor?.work || {};
        const today = new Date();

        // =========================================================
        // 🌟 1. Gatekeeper Logic: ปรับให้รองรับค่า Boolean จาก Frontend
        // =========================================================
        const rawRefType = formData?.ref_Type || '';
        const currentRefType = String(rawRefType).toLowerCase();

        // 🟢 เปลี่ยนมาอ่านค่าจาก Boolean ที่หน้าบ้านส่งมาโดยตรง (เพราะหน้าบ้านสะอาดแล้ว)
        // หรือถ้าหน้าบ้านส่งเป็น ref_Type มาก็ยังรองรับอยู่
        const isActualGuarantor = formData?.hasGuarantor === true || currentRefType === 'guarantor';
        const isActualReference = formData?.hasReference === true || currentRefType === 'reference';
        const hasValidRef = isActualGuarantor || isActualReference;

        // =========================================================
        // 🌟 2. Data Sanitizer: กำจัดคำว่า "ບໍ່ມີ", "ບໍ່ລະບຸ" ให้กลายเป็น null
        // =========================================================
        const cleanDirtyString = (val: any) => {
            // ถ้าไม่มีคนค้ำประกันเลย บังคับคืนค่า null ทันที
            if (!hasValidRef) return null;

            const strVal = String(val).trim().toLowerCase();
            if (
                val === null || val === undefined || val === '' ||
                strVal === 'undefined' || strVal === 'ບໍ່ມີ' ||
                strVal === 'ບໍ່ລະບຸ' || strVal === '0' || val === 0
            ) {
                return null;
            }
            return val;
        };

        const getVal = (val: any, defaultStr = '_________') => {
            if (val === null || val === undefined || val === '' || String(val).trim().toLowerCase() === 'undefined') {
                return defaultStr;
            }
            return val;
        };

        const parseAddress = (addressStr: string | null | undefined) => {
            const defAddr = { village: '', district: '', province: '' };
            if (!addressStr || String(addressStr).trim().toLowerCase() === 'undefined' || String(addressStr).trim() === 'ບໍ່ມີ') {
                return defAddr;
            }

            const clean = (p: string) => {
                if (!p) return '';
                const trimmed = p.trim();
                return trimmed.toLowerCase() === 'undefined' ? '' : trimmed;
            };

            if (addressStr.includes(',')) {
                const parts = addressStr.split(',').map(clean);
                return { village: parts[0] || '', district: parts[1] || '', province: parts[2] || '' };
            } else {
                const parts = addressStr.split(' ').map(clean).filter(Boolean);
                if (parts.length >= 3) {
                    return { province: parts.pop() || '', district: parts.pop() || '', village: parts.join(' ') };
                }
                return { village: clean(addressStr), district: '', province: '' };
            }
        };

        const fullCusAddressStr = fulladdress(customer?.address?.village, customer?.address?.district_id, customer?.address?.province_id) || customer?.address;
        const fullWorkAddressStr = fulladdress(workInfo?.address?.village, workInfo?.address?.district_id, workInfo?.address?.province_id) || (workInfo?.address || workInfo?.location);

        // 🟢 ทำความสะอาดข้อมูล Address ของคนค้ำประกันก่อน
        const safeGuaAddress = cleanDirtyString(guarantor?.address?.village || guarantor?.address);
        const fullGuaAddressStr = safeGuaAddress ? (fulladdress(guarantor?.address?.village, guarantor?.address?.district_id, guarantor?.address?.province_id) || guarantor?.address) : null;

        const safeGuaWorkAddress = cleanDirtyString(guarantorWork?.address?.village || guarantorWork?.address || guarantorWork?.location);
        const fullGuaWorkAddressStr = safeGuaWorkAddress ? (fulladdress(guarantorWork?.address?.village, guarantorWork?.address?.district_id, guarantorWork?.address?.province_id) || (guarantorWork?.address || guarantorWork?.location)) : null;

        const cusAddr = parseAddress(fullCusAddressStr);
        const workAddr = parseAddress(fullWorkAddressStr);
        const guaAddr = parseAddress(fullGuaAddressStr);
        const guaWorkAddr = parseAddress(fullGuaWorkAddressStr);

        // 🌟 1. ເພີ່ມ Helper Function ກວດສອບ Promotion ແບບດຽວກັບ Frontend
        const checkIphone18Campaign = (productName: string, model: string = ''): boolean => {
            const nameToTest = `${productName || ''} ${model || ''}`;
            return /iphone\s*18/i.test(nameToTest);
        };

        // 🌟 2. ຄຳນວນຄ່າ Boolean ເພື່ອສົ່ງໃຫ້ Template
        const isPromotion = checkIphone18Campaign(formData.product?.description, formData.product?.model);

        const data = {
            headerImagePath: headerDataUri,
            footerImagePath: footerDataUri,

            // 🌟 3. ແນບຕົວແປ isPromotion ເຂົ້າໄປໃນ Handlebars Payload
            isPromotion: isPromotion,

            contractNumber: formData.contractNumber || '___________',
            contractDay: formData.contractDate?.day || '___',
            contractMonth: formData.contractDate?.month || '___',
            contractYear: formData.contractDate?.year || '______',

            checkGold: formData.productType?.gold ? 'checked' : '',
            checkGeneral: formData.productType?.general ? 'checked' : '',
            checkMotorcycle: formData.productType?.motorcycle ? 'checked' : '',

            cusName: formData.customer?.fullname || '___________',
            cusDob: formatDate(formData.customer?.dob),
            cusPhone: formData.customer?.phone || '___________',
            cusGender: mapGender(formData.customer?.gender),
            cusMarital: mapMaritalStatus(formData.customer?.maritalStatus),
            cusOccupation: formData.customer?.occupation || '___________',
            cusIdCard: formData.customer?.idCard || '___________',
            cusIdIssueDate: formatDate(formData.customer?.idCardIssueDate),
            cusCensus: formData.customer?.censusBook || '___________',
            cusIdExpiryDate: formatDate(formData.customer?.idCardExpiryDate),
            censusBookIssueDate: formatDate(formData.customer?.censusBookIssueDate),
            cusIssuePlace: formData.customer?.censusAuthorizeBy || '___________',
            cusHouseNo: formData.customer?.houseNumber || '_____',
            cusUnit: formData.customer?.unit || '_____',
            cusVillage: getVal(cusAddr.village, '___________'),
            cusDistrict: getVal(cusAddr.district, '___________'),
            cusProvince: getVal(cusAddr.province, '___________'),

            cusLivedYears: formData.customer?.residenceYears || '___',
            cusLiveWith: formData.customer?.liveWith || '___________',
            cusResStatus: mapResidenceStatus(formData.customer?.residenceStatus),

            workName: formData.work?.companyName || '___________',
            workPhone: formData.work?.phone || '___________',
            workType: formData.work?.businessType || '___________',
            workBusinessDetail: formData.work?.businessDetail || '___________',
            workVillage: getVal(workAddr.village, '___________'),
            workDistrict: getVal(workAddr.district, '___________'),
            workProvince: getVal(workAddr.province, '___________'),

            workYears: formData.work?.workYears || '___',
            workMonths: formData.work?.workMonths || '___',
            workPosition: formData.work?.position || '________________',
            workDepartment: formData.work?.department || '________________',
            workSalary: formatCurrency(formData.work?.salary),
            workSalaryDay: formData.work?.salaryDay || '___',
            workTotalEmp: formData.work?.totalEmployees || '___',
            workOtherIncome: formatCurrency(formData.work?.otherIncome),
            workOtherSource: formData.work?.otherIncomeSource || '___________',

            prodDesc: formData.product?.description || '___________',
            prodType: formData.product?.type || '___________',
            prodBrand: formData.product?.brand || '___________',
            prodModel: formData.product?.model || '___________',
            prodPrice: formatCurrency(formData.product?.price),
            prodDown: formatCurrency(formData.product?.downPayment),
            prodApprove: formatCurrency(formData.product?.approvedAmount),
            prodInterest: formData.product?.interestRate || '___',
            prodTerm: formData.product?.loanTerm || '___',
            prodTotalInt: formatCurrency(formData.product?.totalInterest),
            prodFee: formatCurrency(formData.product?.fee),
            prodMonthly: formatCurrency(formData.product?.monthlyPayment),
            prodFirstInst: formatCurrency(formData.product?.firstInstallment),
            prodPayDay: formData.product?.paymentDay || '___',

            isMotorcycle: formData.productType?.motorcycle,
            motorId: formData.product?.motorcycle?.motorId || '___________',
            motorColor: formData.product?.motorcycle?.motorColor || '___________',
            tankNum: formData.product?.motorcycle?.tankNumber || '___________',
            motorIns: formatCurrency(formData.product?.motorcycle?.insurance),
            motorWarranty: formData.product?.motorcycle?.motorWarranty || '___',

            shopName: formData.shop?.name || '___________',
            shopBranch: formData.shop?.branch || '___________',
            shopCode: formData.shop?.code || '___________',

            // 🌟 3. ใช้ Master Source of Truth ควบคุม Checkbox
            hasGuarantor: hasValidRef,
            checkGuarantor: isActualGuarantor ? 'checked' : '',
            checkReference: isActualReference ? 'checked' : '',

            // 🌟 4. หุ้มด้วย cleanDirtyString() เพื่อล้างคำว่า "ບໍ່ມີ" ทิ้งให้หมด
            guaName: getVal(cleanDirtyString(guarantor?.fullname), '___________'),
            guaDob: formatDate(cleanDirtyString(guarantor?.dob)),
            guaPhone: getVal(cleanDirtyString(guarantor?.phone), '___________'),
            guaGender: mapGender(cleanDirtyString(guarantor?.gender)),
            guaMarital: mapMaritalStatus(cleanDirtyString(guarantor?.maritalStatus)),
            guaOccupation: getVal(cleanDirtyString(guarantor?.occupation), '___________'),
            guaRelation: getVal(cleanDirtyString(guarantor?.relationship), '___________'),
            guaIdCard: getVal(cleanDirtyString(guarantor?.idCard), '___________'),
            guaIdIssueDate: formatDate(cleanDirtyString(guarantor?.idCardIssueDate)),
            guaCensus: getVal(cleanDirtyString(guarantor?.censusBook), '___________'),
            guaCensusIssue: formatDate(cleanDirtyString(guarantor?.censusBookIssueDate)),
            guaIssuePlace: getVal(cleanDirtyString(guarantor?.censusAuthorizeBy), '___________'),
            guaHouseNo: getVal(cleanDirtyString(guarantor?.houseNumber), '_____'),
            guaUnit: getVal(cleanDirtyString(guarantor?.unit), '_____'),

            guaVillage: getVal(guaAddr.village, '___________'),
            guaDistrict: getVal(guaAddr.district, '___________'),
            guaProvince: getVal(guaAddr.province, '___________'),

            guaLivedYears: getVal(cleanDirtyString(guarantor?.residenceYears), '___'),
            guaLiveWith: getVal(cleanDirtyString(guarantor?.liveWith), '___________'),
            guaResStatus: mapResidenceStatus(cleanDirtyString(guarantor?.residenceStatus)),

            guaWorkName: getVal(cleanDirtyString(guarantorWork?.companyName), '___________'),
            guaWorkPhone: getVal(cleanDirtyString(guarantorWork?.phone), '___________'),
            guaWorkType: getVal(cleanDirtyString(guarantorWork?.businessType), '___________'),

            guaWorkVillage: getVal(guaWorkAddr.village, '___________'),
            guaWorkDistrict: getVal(guaWorkAddr.district, '___________'),
            guaWorkProvince: getVal(guaWorkAddr.province, '___________'),

            guaWorkYears: getVal(cleanDirtyString(guarantorWork?.workYears), '___'),
            guaWorkPos: getVal(cleanDirtyString(guarantorWork?.position), '___________'),
            guaWorkSalary: formatCurrency(cleanDirtyString(guarantorWork?.salary)),
            guaWorkSalaryDay: getVal(cleanDirtyString(guarantorWork?.salaryDay), '___'),
            guaWorkTotalEmp: getVal(cleanDirtyString(guarantorWork?.totalEmployees), '___'),
            guaWorkOtherInc: formatCurrency(cleanDirtyString(guarantorWork?.otherIncome)),
            guaWorkOtherSource: getVal(cleanDirtyString(guarantorWork?.otherIncomeSource), '___________'),
        };

        const html = templateCompiled(data);

        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
                '--font-render-hinting=none', '--disable-web-security',
                '--allow-file-access-from-files', '--allow-file-access',
                '--lang=lo-LA,en-US'
            ]
        });

        const page = await browser.newPage();
        await page.setViewport({ width: 1200, height: 800 });
        // await page.setContent(html, { waitUntil: 'networkidle0', timeout: 60000 });
        await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 30000 });
        // 🟢 เพิ่มบรรทัดนี้เข้าไป เพื่อบังคับให้รอ Base64 Font โหลดเข้าหน้าเว็บเสร็จ 100%
        await page.evaluateHandle('document.fonts.ready');
        await new Promise(resolve => setTimeout(resolve, 1000));

        const rawPdf = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '12mm', bottom: '15mm', left: '15mm', right: '15mm' },
            displayHeaderFooter: false,
            preferCSSPageSize: true
        });
        const pdfBuffer = Buffer.from(rawPdf);

        console.log('✅ Contract PDF generated successfully');

        // =========================================================
        // 🟢 2. Save to Redis (ตั้งเวลา 15 นาที)
        // =========================================================
        if (contractId) {
            const cacheKey = `cache:pdf:contract:${contractId}`;
            await redisService.set(cacheKey, pdfBuffer.toString('base64'), 900);
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="loan-contract-${contractId || 'draft'}.pdf"`);
        res.send(pdfBuffer);

    } catch (error: any) {
        console.error('❌ Contract PDF Generation Error:', error);
        res.status(500).json({ success: false, message: 'Failed to generate Contract PDF', error: error.message });
    } finally {
        if (browser) await browser.close();
    }
};

export const generateRepaymentSchedulePDF = async (req: Request, res: Response) => {
    let browser = null;

    try {
        const { loanData, scheduleRows, totals } = req.body;
        const loanId = loanData?.loan_id;

        // =========================================================
        // 🟢 1. Check Redis Cache ก่อนสร้างใหม่
        // =========================================================
        if (loanId) {
            const cacheKey = `cache:pdf:schedule:${loanId}`;
            const cachedPdfBase64 = await redisService.get(cacheKey);

            if (cachedPdfBase64) {
                console.log(`[PDF] 🚀 Serving Schedule PDF from Redis Cache for loan: ${loanId}`);
                const pdfBuffer = Buffer.from(cachedPdfBase64, 'base64');
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename="schedule-${loanId}.pdf"`);
                return res.send(pdfBuffer);
            }
        }
        // =========================================================
        console.log(`[PDF] 📄 Generating Repayment Schedule PDF for loan: `, loanId);

        const templatePath = path.join(__dirname, '../templates/repayment-schedule-template.html');
        if (!fs.existsSync(templatePath)) throw new Error(`Template file not found at: ${templatePath}`);
        const templateSource = fs.readFileSync(templatePath, 'utf-8');

        const fontPath = path.resolve(__dirname, '../assets/fonts/phetsarath_ot.ttf');
        const fontBase64 = fs.existsSync(fontPath) ? fs.readFileSync(fontPath, 'base64') : '';
        const fontUrl = fontBase64 ? `data:font/ttf;charset=utf-8;base64,${fontBase64}` : '';

        let htmlContent = templateSource.replace('{{fontPath}}', fontUrl);

        const headerPath = path.resolve(__dirname, '../../public/image/latter head Insee1.png');
        const headerBase64 = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'base64') : '';
        const headerDataUri = headerBase64 ? `data:image/png;base64,${headerBase64}` : '';

        const footerPath = path.resolve(__dirname, '../../public/image/footer.png');
        const footerBase64 = fs.existsSync(footerPath) ? fs.readFileSync(footerPath, 'base64') : '';
        const footerDataUri = footerBase64 ? `data:image/png;base64,${footerBase64}` : '';

        const qrPath = path.resolve(__dirname, '../../public/image/QR_IDMI.jpeg');
        let qrCodeBase64 = '';
        if (fs.existsSync(qrPath)) {
            const qrBuffer = fs.readFileSync(qrPath);
            qrCodeBase64 = `data:image/jpeg;base64,${qrBuffer.toString('base64')}`;
        }

        const customAddress = fulladdress(loanData.customer.address, loanData.customer.district_id, loanData.customer.province_id);
        const data = {
            headerImagePath: headerDataUri,
            footerImagePath: footerDataUri,
            interestTypeName: loanData.interest_type === 'effective_rate' ? 'ຫຼຸດຕົ້ນຫຼຸດດອກ' : 'ສະເໝີຕົວ',
            contractNumber: loanData.loan_contracts?.[0]?.loan_contract_number || loanData.loan_id || '________________',
            customerName: `${loanData.customer?.first_name || ''} ${loanData.customer?.last_name || ''}`.trim() || '________________',
            customerAddress: customAddress || loanData.customer?.address || '________________',
            customerPhone: loanData.customer?.phone || '________________',
            productPrice: formatCurrency(Number(loanData.total_amount)),
            downPayment: formatCurrency(loanData.down_payment),
            approvedAmount: formatCurrency(Number(loanData.total_amount) - Number(loanData.down_payment || 0)),
            interestRate: loanData.interest_rate_at_apply,
            interestRateType: loanData.interest_rate_type === 'yearly' ? '(ຕໍ່ປີ)' : '(ຕໍ່ເດືອນ)',
            startDate: formatDate(scheduleRows.length > 0 ? scheduleRows[0].due_date : null),
            endDate: formatDate(scheduleRows.length > 0 ? scheduleRows[scheduleRows.length - 1].due_date : null),
            paymentDay: loanData.payment_day || '___',
            loanTerm: loanData.loan_period || '___',
            schedule: scheduleRows.map((row: any) => ({
                installment_number: row.installment_number,
                due_date: formatDate(row.due_date),
                principal: formatCurrency(row.principal),
                interest: formatCurrency(row.interest),
                total_amount: formatCurrency(row.total_amount),
                remaining_balance: formatCurrency(row.remaining_balance)
            })),
            totalPrincipal: formatCurrency(totals.principal),
            totalInterest: formatCurrency(totals.interest),
            totalAmount: formatCurrency(totals.amount),
            qrCodeBase64: qrCodeBase64
        };

        const templateCompiled = handlebars.compile(htmlContent);
        const html = templateCompiled(data);

        // 🌟 1. เพิ่ม Flags สำหรับ Docker ให้ทำงานเบาที่สุด
        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--no-zygote',              // ลดการใช้ RAM
                // '--single-process',         // ป้องกัน Process ค้างใน Docker
                '--font-render-hinting=none',
                '--disable-web-security',
                '--lang=lo-LA,en-US'
            ]
        });

        const page = await browser.newPage();
        await page.setViewport({ width: 1200, height: 800 });

        await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 });

        // 🌟 2. ป้องกัน Font ค้าง: ใช้ Promise.race เพื่อบังคับข้ามถ้า Font โหลดนานเกิน 2 วินาทีใน Docker
        try {
            await Promise.race([
                page.evaluateHandle('document.fonts.ready'),
                new Promise(resolve => setTimeout(resolve, 2000)) // ถ้าเกิน 2 วิ ให้ไปต่อเลย
            ]);
        } catch (e) {
            console.warn('⚠️ Font loading timeout, proceeding...');
        }

        // 🌟 1. สร้าง Footer Template (ใส่รูป Base64 และ span.pageNumber ลงไปตรงนี้)
        const footerTemplate = `
    <div style="width: 100%; height: 45mm; margin: 0; padding: 0; position: relative; -webkit-print-color-adjust: exact;">
        <img src="${footerDataUri}" style="width: 100%; height: 100%; object-fit: contain; position: absolute; bottom: 0; left: 0;">
        <div style="position: absolute; right: 20mm; bottom: 10mm; font-size: 11px; font-weight: bold; font-family: sans-serif; color: black; z-index: 10;">
            <span class="pageNumber"></span>
        </div>
    </div>
`;

        // 🌟 2. สั่ง Generate PDF
        const rawPdf = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '0', bottom: '0', left: '0', right: '0' }, // 🟢 ต้องเป็น 0 ทั้งหมดเพื่อให้ HTML คุมเต็มพื้นที่
            displayHeaderFooter: false, // 🟢 ปิดไปเลยครับ
            preferCSSPageSize: true
        });

        const pdfBuffer = Buffer.from(rawPdf);
        console.log('✅ Schedule PDF generated successfully');

        if (loanId) {
            const cacheKey = `cache:pdf:schedule:${loanId}`;
            await redisService.set(cacheKey, pdfBuffer.toString('base64'), 900);
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="schedule-${loanId || 'draft'}.pdf"`);
        res.send(pdfBuffer);

    } catch (error: any) {
        console.error('❌ Schedule PDF Generation Error:', error);
        res.status(500).json({ success: false, message: 'Failed to generate Schedule PDF', error: error.message });
    } finally {
        if (browser) await browser.close();
    }
};

export const generateDeliveryReceiptPDF = async (req: Request, res: Response) => {
    let browser = null;

    try {
        const { loanData, receiptData, receiverPhone, deliveryAddress } = req.body;
        const receiptId = receiptData?.receipts_id || loanData?.delivery_receipts?.[0]?.receipts_id;
        console.log('check data', loanData);

        // =========================================================
        // 🟢 1. Check Redis Cache ก่อนสร้างใหม่ (อ้างอิงหลักการ Hybrid System)
        // =========================================================
        if (receiptId) {
            const cacheKey = `cache:pdf:receipt:${receiptId}`;
            const cachedPdfBase64 = await redisService.get(cacheKey);

            if (cachedPdfBase64) {
                console.log(`[PDF] 🚀 Serving Receipt PDF from Redis Cache for receipt: ${receiptId}`);
                const pdfBuffer = Buffer.from(cachedPdfBase64, 'base64');
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename="receipt-${receiptId}.pdf"`);
                return res.send(pdfBuffer);
            }
        }
        // =========================================================

        console.log('📄 Generating Delivery Receipt PDF for receipt:', receiptId);

        const templatePath = path.join(__dirname, '../templates/loan-receipt-template.html');
        if (!fs.existsSync(templatePath)) throw new Error(`Template file not found at: ${templatePath}`);
        const templateSource = fs.readFileSync(templatePath, 'utf-8');

        const logoPath = path.resolve(__dirname, '../../public/image/LOGO INSEE.png');
        const logoBase64 = fs.existsSync(logoPath) ? fs.readFileSync(logoPath, 'base64') : '';
        const logoDataUri = logoBase64 ? `data:image/png;base64,${logoBase64}` : '';

        const fontPath = path.resolve(__dirname, '../assets/fonts/phetsarath_ot.ttf');
        const fontBase64 = fs.existsSync(fontPath) ? fs.readFileSync(fontPath, 'base64') : '';
        const fontUrl = fontBase64 ? `data:font/ttf;charset=utf-8;base64,${fontBase64}` : '';

        const headerPath = path.resolve(__dirname, '../../public/image/latter head Insee1.png');
        const headerBase64 = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'base64') : '';
        const headerDataUri = headerBase64 ? `data:image/png;base64,${headerBase64}` : '';

        const footerPath = path.resolve(__dirname, '../../public/image/footer.png');
        const footerBase64 = fs.existsSync(footerPath) ? fs.readFileSync(footerPath, 'base64') : '';
        const footerDataUri = footerBase64 ? `data:image/png;base64,${footerBase64}` : '';

        let htmlContent = templateSource;
        htmlContent = htmlContent.replace(/{{fontPath}}/g, fontUrl);

        const customer = loanData?.customer || {};
        const product = loanData?.product || {};
        const partner = product?.partner || {};
        const workInfo = customer?.work_info?.[0] || customer?.customer_work_infos?.[0] || {};
        const receipt = receiptData || loanData?.delivery_receipts?.[0] || {};
        const contract = loanData?.loan_contracts?.[0] || {};

        const rawRefType = contract?.ref_Type || contract?.ref_type || '';
        const currentRefType = rawRefType.toLowerCase();

        // =========================================================
        // 🟢 2. Smart Fallback Logic สำหรับผู้ค้ำประกัน (Guarantor)
        // =========================================================
        let activeGuarantor: any = {};
        const gList = loanData?.loan_guarantors || [];

        if (gList.length > 0 && gList[0]) {
            activeGuarantor = {
                name: gList[0].name,
                phone: gList[0].phone,
                identity_number: gList[0].identity_number,
                date_of_birth: gList[0].date_of_birth,
                address: gList[0].address || '',
                relationship: gList[0].relationship,
                work_company_name: gList[0].work_company_name,
                work_salary: gList[0].work_salary,
                work_location: gList[0].work_location || '',
                district_id: gList[0]?.district_id,
                province_id: gList[0]?.province_id,
                work_district_id: gList[0]?.work_district_id, // เพิ่มบรรทัดนี้
                work_province_id: gList[0]?.work_province_id  // เพิ่มบรรทัดนี้
            };
        } else {
            activeGuarantor = {
                name: contract?.ref_name || contract?.refName,
                phone: contract?.ref_phone || contract?.refPhone,
                identity_number: contract?.ref_id_pass_number || contract?.refIdPassNumber,
                date_of_birth: contract?.ref_date_of_birth || contract?.refDateOfBirth,
                address: contract?.ref_address || contract?.refAddress || '',
                relationship: contract?.ref_relationship || contract?.refRelationship,
                work_company_name: contract?.ref_company_name || contract?.refCompanyName,
                work_salary: contract?.ref_income || contract?.refIncome,
                work_location: contract?.ref_company_location || contract?.refCompanyLocation || '',
                district_id: contract?.ref_district_id,
                province_id: contract?.ref_province_id,
                work_district_id: contract?.ref_work_district_id, // เพิ่มบรรทัดนี้ (ตรวจสอบชื่อ key จาก db)
                work_province_id: contract?.ref_work_province_id  // เพิ่มบรรทัดนี้ (ตรวจสอบชื่อ key จาก db)
            };
        }

        const today = new Date();

        // =========================================================
        // 🟢 3. Helper Functions (Robust Parsing & Master Data)
        // =========================================================
        const LAO_PROVINCES: Record<string, string> = {
            '01': 'ນະຄອນຫຼວງວຽງຈັນ', '02': 'ຜົ້ງສາລີ', '03': 'ຫຼວງນ້ຳທາ',
            '04': 'ອຸດົມໄຊ', '05': 'ບໍ່ແກ້ວ', '06': 'ຫຼວງພະບາງ',
            '07': 'ຫົວພັນ', '08': 'ໄຊຍະບູລີ', '09': 'ຊຽງຂວາງ',
            '10': 'ວຽງຈັນ', '11': 'ບໍລິຄຳໄຊ', '12': 'ຄຳມ່ວນ',
            '13': 'ສະຫວັນນະເຂດ', '14': 'ສາລະວັນ', '15': 'ເຊກອງ',
            '16': 'ຈຳປາສັກ', '17': 'ອັດຕະປື', '18': 'ໄຊສົມບູນ'
        };

        const getVal = (val: any, defaultStr = '________________') => {
            if (val === null || val === undefined || val === '' || String(val).trim().toLowerCase() === 'undefined') {
                return defaultStr;
            }
            return val;
        };

        const parseAddress = (addressStr: string | null | undefined) => {
            const defAddr = { village: '', district: '', province: '' };
            if (!addressStr || String(addressStr).trim().toLowerCase() === 'undefined') return defAddr;

            const clean = (p: string) => {
                if (!p) return '';
                const trimmed = p.trim();
                return trimmed.toLowerCase() === 'undefined' ? '' : trimmed;
            };

            if (addressStr.includes(',')) {
                const parts = addressStr.split(',').map(clean);
                return {
                    village: parts[0] || '',
                    district: parts[1] || '',
                    province: parts[2] || ''
                };
            } else {
                const parts = addressStr.split(' ').map(clean).filter(Boolean);
                if (parts.length >= 3) {
                    return { province: parts.pop() || '', district: parts.pop() || '', village: parts.join(' ') };
                }
                return { village: clean(addressStr), district: '', province: '' };
            }
        };

        const getSafeFullAddress = (rawAddress: string, districtId?: any, provinceId?: any) => {
            if (districtId && provinceId) {
                try {
                    const mapped = fulladdress(rawAddress, districtId, provinceId);
                    if (mapped) return mapped;
                } catch (error) {
                    console.warn('⚠️ fulladdress lookup failed, falling back to raw string.');
                }
            }
            return rawAddress;
        };

        const fullCusAddressStr = getSafeFullAddress(customer?.address, customer?.district_id, customer?.province_id);
        const fullWorkAddressStr = getSafeFullAddress(workInfo?.address || workInfo?.location, workInfo?.district_id, workInfo?.province_id);
        const fullGuaAddressStr = getSafeFullAddress(activeGuarantor.address, activeGuarantor.district_id, activeGuarantor.province_id);
        const fullGuaWorkAddressStr = getSafeFullAddress(activeGuarantor.work_location, activeGuarantor.work_district_id, activeGuarantor.work_province_id);

        const cusAddr = parseAddress(fullCusAddressStr);
        const workAddr = parseAddress(fullWorkAddressStr);
        const guaAddr = parseAddress(fullGuaAddressStr);
        const guaWorkAddr = parseAddress(fullGuaWorkAddressStr);

        // =========================================================
        // 🚨 BEST PRACTICE OVERRIDE: ใช้ Master Data อ้างอิงความถูกต้อง
        // =========================================================
        if (customer?.province_id && LAO_PROVINCES[customer.province_id]) {
            cusAddr.province = LAO_PROVINCES[customer.province_id];
        }
        if (workInfo?.province_id && LAO_PROVINCES[workInfo.province_id]) {
            workAddr.province = LAO_PROVINCES[workInfo.province_id];
        }
        if (activeGuarantor.province_id && LAO_PROVINCES[activeGuarantor.province_id]) {
            guaAddr.province = LAO_PROVINCES[activeGuarantor.province_id];
        }
        if (activeGuarantor.work_province_id && LAO_PROVINCES[activeGuarantor.work_province_id]) {
            guaWorkAddr.province = LAO_PROVINCES[activeGuarantor.work_province_id];
        }
        // =========================================================

        const price = Number(loanData?.total_amount || product.price || 0);
        const downPayment = Number(loanData?.down_payment || 0);
        const approvedAmount = price - downPayment;
        const term = Number(loanData?.loan_period || 0);
        const monthlyPay = Number(loanData?.monthly_pay || 0);
        const interestRate = Number(loanData?.interest_rate_at_apply || 0) / 100;
        const isEffectiveRate = loanData?.interest_type === 'effective_rate';

        let totalInterest = 0;
        if (isEffectiveRate) {
            if (interestRate > 0 && term > 0) {
                const pmt = (approvedAmount * interestRate * Math.pow(1 + interestRate, term)) / (Math.pow(1 + interestRate, term) - 1);
                totalInterest = (pmt * term) - approvedAmount;
            }
        } else {
            totalInterest = approvedAmount * interestRate * term;
        }
        if (totalInterest < 0) totalInterest = 0;

        const typeName = String(product.productType?.type_name || product.product_type?.name || product.type || '').trim();
        const typeId = Number(product.productType_id || product.producttype_id || 0);

        const isGold = typeName.includes('ຄຳ') || typeName.toLowerCase().includes('gold') || typeId === 8 || typeId === 1;
        const isMoto = typeName.includes('ລົດ') || typeName.toLowerCase().includes('motor') || typeId === 2;
        const isGen = !isGold && !isMoto;

        // =========================================================
        // 🟢 4. Map Data to Template
        // =========================================================
        const data = {
            headerImagePath: headerDataUri,
            footerImagePath: footerDataUri,
            logoPath: logoDataUri,
            contractNumber: getVal(contract ? contract.loan_contract_number : receipt?.receipts_id),
            contractDay: String(today.getDate()).padStart(2, '0'),
            contractMonth: String(today.getMonth() + 1).padStart(2, '0'),
            contractYear: String(today.getFullYear()),

            checkGold: isGold ? '✔' : '',
            checkMotorcycle: isMoto ? '✔' : '',
            checkGeneral: isGen ? '✔' : '',

            cusName: getVal(`${customer.first_name || ''} ${customer.last_name || ''}`.trim()),
            cusDob: getVal(formatDate(customer.date_of_birth)),
            cusPhone: getVal(customer.phone),
            cusIdCard: getVal(customer.identity_number),
            cusVillage: getVal(cusAddr.village, '____________'),
            cusDistrict: getVal(cusAddr.district, '____________'),
            cusProvince: getVal(cusAddr.province, '____________'),

            workName: getVal(workInfo?.company_name || workInfo?.companyName),
            workVillage: getVal(workAddr?.village, '____________'),
            workDistrict: getVal(workAddr?.district, '____________'),
            workProvince: getVal(workAddr?.province, '____________'),
            workDepartment: getVal(workInfo?.department),
            workYears: getVal(workInfo?.duration_years || workInfo?.workYears, '___'),
            workMonths: getVal(workInfo?.duration_months || workInfo?.workMonths, '___'),
            workPosition: getVal(workInfo?.position || customer?.occupation),
            workSalary: getVal(formatCurrency(workInfo?.salary || customer?.income_per_month)),

            prodDesc: getVal(product.product_name),
            prodType: getVal(isGold ? 'ສິນຄ້າຄຳ' : isMoto ? 'ສິນຄ້າລົດຈັກ' : 'ສິນຄ້າທົ່ວໄປ'),
            prodBrand: getVal(product.brand),
            prodModel: getVal(product.model),
            prodPrice: getVal(formatCurrency(price)),
            prodDown: getVal(formatCurrency(downPayment)),
            prodApprove: getVal(formatCurrency(approvedAmount)),
            prodInterest: getVal(loanData?.interest_rate_at_apply, '___'),
            prodTerm: getVal(term, '___'),
            prodTotalInt: getVal(formatCurrency(totalInterest > 0 ? totalInterest : 0)),
            prodFee: getVal(formatCurrency(loanData?.fee)),
            prodMonthly: getVal(formatCurrencyV2(monthlyPay)),
            prodFirstInst: getVal(formatCurrency(loanData?.first_installment_amount)),
            prodPayDay: getVal(loanData?.payment_day, '___'),
            shopName: getVal(partner.shop_name),
            shopBranch: getVal(partner.branch || 'ສຳນັກງານໃຫຍ່'),

            hasGuarantor: currentRefType === 'guarantor' ? '✔' : '',
            hasReference: currentRefType === 'reference' ? '✔' : '',

            guaName: getVal(activeGuarantor.name),
            guaDob: getVal(formatDate(activeGuarantor.date_of_birth)),
            guaPhone: getVal(activeGuarantor.phone),
            guaIdCard: getVal(activeGuarantor.identity_number),
            guaVillage: getVal(guaAddr?.village, '____________'),
            guaDistrict: getVal(guaAddr?.district, '____________'),
            guaProvince: getVal(guaAddr?.province, '____________'),

            guaWorkName: getVal(activeGuarantor.work_company_name),
            guaWorkVillage: getVal(guaWorkAddr?.village, '____________'),
            guaWorkDistrict: getVal(guaWorkAddr?.district, '____________'),
            guaWorkProvince: getVal(guaWorkAddr?.province, '____________'),
            guaIncome: getVal(formatCurrency(activeGuarantor.work_salary)),
            guaRelation: getVal(activeGuarantor.relationship),

            approveChecked: receipt?.status === 'approved' ? '✔' : '',
            rejectChecked: receipt?.status === 'rejected' ? '✔' : ''
        };

        const templateCompiled = handlebars.compile(htmlContent);
        const html = templateCompiled(data);

        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
                '--font-render-hinting=none', '--disable-web-security',
                '--allow-file-access-from-files', '--allow-file-access',
                '--lang=lo-LA,en-US'
            ]
        });

        const page = await browser.newPage();
        await page.setViewport({ width: 1200, height: 800 });

        try {
            await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 30000 });
            await page.evaluateHandle('document.fonts.ready');
        } catch (e: any) {
            console.warn('⚠️ ຂໍ້ຄວາມເຕືອນ: ໜ້າເວັບໂຫຼດຊ້າກວ່າປົກກະຕິ. ລະບົບກຳລັງບັງຄັບສ້າງ PDF ຕໍ່ໄປ...');
        }

        await new Promise(resolve => setTimeout(resolve, 1000));

        const rawPdf = await page.pdf({
            format: 'A4',
            printBackground: true,
            margin: { top: '12mm', bottom: '15mm', left: '15mm', right: '15mm' },
            displayHeaderFooter: false,
            preferCSSPageSize: true
        });

        const pdfBuffer = Buffer.from(rawPdf);

        console.log('✅ Delivery Receipt PDF generated successfully');

        // =========================================================
        // 🟢 5. Save to Redis (ตั้งเวลา 15 นาที)
        // =========================================================
        if (receiptId) {
            const cacheKey = `cache:pdf:receipt:${receiptId}`;
            await redisService.set(cacheKey, pdfBuffer.toString('base64'), 900);
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="receipt-${receiptId || 'draft'}.pdf"`);
        res.send(pdfBuffer);

    } catch (error: any) {
        console.error('❌ Delivery Receipt PDF Generation Error:', error);
        res.status(500).json({ success: false, message: 'Failed to generate Delivery Receipt PDF', error: error.message });
    } finally {
        if (browser) await browser.close();
    }
};
