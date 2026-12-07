import { MedusaService, Module } from "@medusajs/framework/utils";
import AccountEmailChallenge from "./models/account-email-challenge";
import AccountEmailRate from "./models/account-email-rate";

class CustomerEmailCodeModuleService extends MedusaService({ AccountEmailChallenge, AccountEmailRate }) {}

export default Module("customerEmailCode", { service: CustomerEmailCodeModuleService });
