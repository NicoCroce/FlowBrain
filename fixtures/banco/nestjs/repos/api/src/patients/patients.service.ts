import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { Patient } from "./patient.entity";

@Injectable()
export class PatientsService {
  constructor(
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
    private readonly dataSource: DataSource,
  ) {}

  list(): Promise<Patient[]> {
    return this.patients.find({ select: { id: true, fullName: true } });
  }

  async get(id: number): Promise<Patient> {
    const patient = await this.patients.findOne({ where: { id } });
    if (!patient) throw new NotFoundException(`patient ${id}`);
    return patient;
  }

  searchByEmail(email: string): Promise<Array<{ id: number; full_name: string }>> {
    return this.dataSource.query("SELECT id, full_name FROM patients WHERE email = $1", [email]);
  }

  register(data: { fullName: string; email: string }): Promise<Patient> {
    // this.patients.create es Repository.create de TypeORM, no AppointmentsRepository.create.
    return this.patients.save(this.patients.create(data));
  }

  async rename(id: number, fullName: string): Promise<void> {
    await this.get(id);
    await this.patients.update(id, { fullName });
  }

  async remove(id: number): Promise<void> {
    await this.patients.delete(id);
  }

  // Nadie la llama: quedó de un export viejo.
  async exportCsv(): Promise<string> {
    const rows = await this.list();
    return rows.map((p) => `${p.id};${p.fullName}`).join("\n");
  }
}
