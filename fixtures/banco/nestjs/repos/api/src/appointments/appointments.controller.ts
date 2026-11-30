import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import { CommandBus } from "@nestjs/cqrs";
import { IsDateString, IsInt } from "class-validator";
import { AuthGuard } from "../common/auth.guard";
import { AppointmentsRepository } from "./appointments.repository";
import { BookAppointmentCommand } from "./book-appointment";

const APPOINTMENTS_PATH = "appointments";

export class BookAppointmentDto {
  @IsInt()
  patientId!: number;

  @IsDateString()
  startsAt!: string;
}

@Controller({ path: APPOINTMENTS_PATH })
@UseGuards(AuthGuard)
export class AppointmentsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly appointments: AppointmentsRepository,
  ) {}

  @Get("patient/:patientId")
  listForPatient(@Param("patientId") patientId: string) {
    return this.appointments.findForPatient(Number(patientId));
  }

  @Post()
  book(@Body() dto: BookAppointmentDto) {
    return this.commandBus.execute(new BookAppointmentCommand(dto.patientId, new Date(dto.startsAt)));
  }

  @Delete(":id")
  async cancel(@Param("id") id: string) {
    await this.appointments.archive(Number(id));
  }
}
