import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { IsEmail, IsString } from "class-validator";
import { AuthGuard } from "../common/auth.guard";
import { PatientsService } from "./patients.service";

export class CreatePatientDto {
  @IsString()
  fullName!: string;

  @IsEmail()
  email!: string;
}

export class RenamePatientDto {
  @IsString()
  fullName!: string;
}

@Controller("patients")
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  list() {
    return this.patients.list();
  }

  @Get("search")
  search(@Query("email") email: string) {
    return this.patients.searchByEmail(email);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.patients.get(Number(id));
  }

  @Post()
  @UseGuards(AuthGuard)
  create(@Body() dto: CreatePatientDto) {
    return this.patients.register(dto);
  }

  @Put(":id")
  @UseGuards(AuthGuard)
  async rename(@Param("id") id: string, @Body() dto: RenamePatientDto, @Req() req: any) {
    await this.patients.rename(Number(id), dto.fullName);
    // req es any: este touch no es AuditedRepository.touch, no se puede saber qué es.
    req.audit.touch(Number(id), "renamed");
  }

  @Delete(":id")
  @UseGuards(AuthGuard)
  remove(@Param("id") id: string) {
    return this.patients.remove(Number(id));
  }
}
