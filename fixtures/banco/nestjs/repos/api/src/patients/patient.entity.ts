import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity("patients")
export class Patient {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: "full_name" })
  fullName!: string;

  @Column({ unique: true })
  email!: string;
}
