CREATE TABLE `financial_reports` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `startDate` DATE NOT NULL,
    `endDate` DATE NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `financial_report_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `reportId` INTEGER NOT NULL,
    `date` DATE NOT NULL,
    `description` VARCHAR(255) NOT NULL,
    `income` DECIMAL(10,2) NOT NULL,
    `expense` DECIMAL(10,2) NOT NULL,
    `note` VARCHAR(255) NOT NULL,
    PRIMARY KEY (`id`),
    CONSTRAINT `financial_report_items_reportId_fkey` FOREIGN KEY (`reportId`)
        REFERENCES `financial_reports`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
