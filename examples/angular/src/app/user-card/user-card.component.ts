import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface User {
  id: number;
  name: string;
  email: string;
  active: boolean;
}

@Component({
  selector: 'app-user-card',
  standalone: true,
  templateUrl: './user-card.component.html',
})
export class UserCardComponent {
  @Input({ required: true }) user!: User;
  @Output() selected = new EventEmitter<number>();

  get initials(): string {
    return this.user.name
      .split(' ')
      .filter(Boolean)
      .map((part) => part[0].toUpperCase())
      .slice(0, 2)
      .join('');
  }

  select(): void {
    if (this.user.active) {
      this.selected.emit(this.user.id);
    }
  }
}
