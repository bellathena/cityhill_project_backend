ALTER TABLE `utilities` ADD COLUMN `useMeter` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `utility_usages`
  ADD COLUMN `previousReading` DECIMAL(12,2) NULL,
  ADD COLUMN `currentReading` DECIMAL(12,2) NULL,
  ADD COLUMN `monthlyContractId` INTEGER NULL,
  ADD CONSTRAINT `utility_usages_monthlyContractId_fkey`
    FOREIGN KEY (`monthlyContractId`) REFERENCES `monthly_contracts`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;
