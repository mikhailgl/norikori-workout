"""Single-instance operator-owned SQLite, account-scoped queries.
The database itself is plaintext. All owner IDs are server-validated subjects.
"""
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
import json
import os
from pathlib import Path
import sqlite3
from uuid import UUID, uuid4

from .models import WorkoutSessionPayload, WorkoutTemplatePayload, SessionExercise, SessionSet

def dump(value):
    return json.dumps(value, separators=(",",":"), allow_nan=False)

class Store:
    def __init__(self, path):
        self.path=Path(path).absolute()
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if self.path.parent.is_symlink() or self.path.parent.stat().st_mode & 0o077:
            raise ValueError("Use a private data directory (mode 0700).")
        if not self.path.exists():
            fd=os.open(self.path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
            os.close(fd)
        if self.path.is_symlink() or not self.path.is_file() or self.path.stat().st_mode & 0o077:
            raise ValueError("SQLite file must be regular and private (mode 0600).")
        with self.tx() as db:
            db.executescript("""
            create table if not exists plans(owner text not null,id text not null,payload text not null,revision int not null,updated_at text not null,primary key(owner,id));
            create table if not exists workouts(owner text not null,id text not null,payload text not null,revision int not null,started_at text not null,finished_at text,primary key(owner,id));
            create unique index if not exists active_per_owner on workouts(owner) where finished_at is null;
            create table if not exists account_generations(owner text primary key,generation integer not null check(generation>=0));
            create table if not exists plan_intents(owner text not null,id text not null,generation integer not null,expires_at text not null,primary key(owner,id));
            create table if not exists deleted_plan_ids(owner text not null,id text not null,primary key(owner,id));
            """)

    @contextmanager
    def tx(self):
        db=sqlite3.connect(self.path,timeout=8)
        db.row_factory=sqlite3.Row
        db.execute("pragma secure_delete=on")
        try:
            db.execute("begin immediate")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def _owner(owner):
        return str(UUID(owner))
    @staticmethod
    def _now():
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _generation(db,owner):
        row=db.execute("select generation from account_generations where owner=?",(owner,)).fetchone()
        return row["generation"] if row else 0

    def generation(self,owner):
        owner=self._owner(owner)
        with self.tx() as db:
            return self._generation(db,owner)

    def _check_generation(self,db,owner,expected):
        if self._generation(db,owner)!=expected:
            raise ValueError("Workout records were cleared. Open a new card or retrieve the current account generation before a new action.")

    @staticmethod
    def _card(row,generation):
        return {"widget":"workout-session","generation":generation,"record_id":row["id"],"payload":json.loads(row["payload"]),
                "revision":row["revision"],"started_at":row["started_at"],"finished_at":row["finished_at"]}

    @staticmethod
    def _plan(row):
        return {"id":row["id"],**json.loads(row["payload"]),"revision":row["revision"],"schedule":None}

    @staticmethod
    def _fetch(db,table,owner,id):
        # Table chosen only by internal literals below; ID never changes ownership.
        assert table in ("plans","workouts")
        row=db.execute(f"select * from {table} where owner=? and id=?",(owner,str(id))).fetchone()
        if row is None: raise ValueError("Record not found in this account.")
        return row

    @staticmethod
    def _active(db,owner):
        return db.execute("select * from workouts where owner=? and finished_at is null",(owner,)).fetchone()

    @staticmethod
    def _check(row,expected):
        if row["revision"]!=expected:
            raise ValueError("Record changed. Reopen the latest version and review before editing.")

    def plans(self,owner,limit,offset):
        owner=self._owner(owner)
        with self.tx() as db:
            rows=db.execute("select * from plans where owner=? order by updated_at desc,id limit ? offset ?",(owner,limit+1,offset)).fetchall()
            active=self._active(db,owner)
            return {"widget":"workout-plans","generation":self._generation(db,owner),"records":[self._plan(r) for r in rows[:limit]],"next_offset":offset+limit if len(rows)>limit else None,
                    "active_draft":{"id":active["id"],"record_id":active["id"],"title":json.loads(active["payload"])["title"],"revision":active["revision"]} if active else None}

    def issue_plan_intent(self,owner,plan,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            now=self._now()
            db.execute("delete from plan_intents where owner=? and expires_at<=?",(owner,now))
            if db.execute("select count(*) from plan_intents where owner=?",(owner,)).fetchone()[0]>=1000:
                raise ValueError("Too many open plan cards. Wait for expired cards before opening another.")
            id=str(uuid4())
            expires=(datetime.now(timezone.utc)+timedelta(days=1)).isoformat()
            db.execute("insert into plan_intents values(?,?,?,?)",(owner,id,generation,expires))
            payload=plan.model_dump(mode="json") if plan is not None else {"name":"New Workout Plan","description":None,"items":[{"ex":"","sets":3,"reps":8}]}
            return {"widget":"workout-template","record_id":id,"generation":generation,"payload":payload}

    def save_plan(self,owner,plan,id,generation):
        owner=self._owner(owner);id=str(id);payload=plan.model_dump(mode="json")
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            if db.execute("select 1 from deleted_plan_ids where owner=? and id=?",(owner,id)).fetchone():
                raise ValueError("This plan was deleted. Create a new card before saving a new plan.")
            prior=db.execute("select * from plans where owner=? and id=?",(owner,id)).fetchone()
            if prior:
                if json.loads(prior["payload"])!=payload: raise ValueError("Record ID already used for different content.")
                return {"generation":generation,"id":id,"name":payload["name"],"revision":prior["revision"]}
            intent=db.execute("select 1 from plan_intents where owner=? and id=? and generation=? and expires_at>?",(owner,id,generation,self._now())).fetchone()
            if not intent:
                raise ValueError("Plan card expired, was cleared, or belongs to another account. Open a new card and review it before saving.")
            db.execute("insert into plans values(?,?,?,?,?)",(owner,id,dump(payload),0,self._now()))
            db.execute("delete from plan_intents where owner=? and id=?",(owner,id))
            return {"generation":generation,"id":id,"name":payload["name"],"revision":0}

    def update_plan(self,owner,id,plan,expected,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"plans",owner,id);self._check(row,expected)
            db.execute("update plans set payload=?,revision=revision+1,updated_at=? where owner=? and id=?",(dump(plan.model_dump(mode="json")),self._now(),owner,str(id)))
            return {"generation":generation,"id":str(id),"name":plan.name,"revision":expected+1}

    def delete_plan(self,owner,id,expected,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            self._check(self._fetch(db,"plans",owner,id),expected)
            db.execute("insert or ignore into deleted_plan_ids values(?,?)",(owner,str(id)))
            db.execute("delete from plans where owner=? and id=?",(owner,str(id)))
            return {"generation":generation,"deleted":True,"plan_id":str(id)}

    def _insert_workout(self,db,owner,session,generation):
        id=str(uuid4())
        db.execute("insert into workouts values(?,?,?,?,?,null)",(owner,id,dump(session.model_dump(mode="json")),0,self._now()))
        return self._card(self._fetch(db,"workouts",owner,id),generation)

    def start(self,owner,session,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            prior=self._active(db,owner)
            return self._card(prior,generation) if prior else self._insert_workout(db,owner,session,generation)

    def start_plan(self,owner,id,generation,replace=False,expected_draft_id=None,expected_draft_revision=None):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            plan=self._fetch(db,"plans",owner,id);prior=self._active(db,owner)
            if prior:
                if not replace:return {"widget":"workout-session","draft_conflict":{"existing":self._card(prior,generation),"requested_plan":self._plan(plan)}}
                if str(expected_draft_id)!=prior["id"] or expected_draft_revision!=prior["revision"]:
                    raise ValueError("Active workout changed. Reopen and confirm before replacing.")
                db.execute("delete from workouts where owner=? and id=?",(owner,prior["id"]))
            elif replace:
                raise ValueError("Previously reviewed active workout no longer exists. Start the plan normally.")
            payload=WorkoutTemplatePayload.model_validate_json(plan["payload"])
            return self._insert_workout(db,owner,WorkoutSessionPayload(title=payload.name,description=payload.description,
                exercises=[SessionExercise(name=item.ex,sets=[SessionSet(reps=item.reps) for _ in range(item.sets)]) for item in payload.items]),generation)

    def draft(self,owner,id=None):
        owner=self._owner(owner)
        with self.tx() as db:
            row=self._fetch(db,"workouts",owner,id) if id else self._active(db,owner)
            if not row or row["finished_at"] is not None:raise ValueError("Active workout not found in this account.")
            return self._card(row,self._generation(db,owner))

    def sync(self,owner,id,revision,session,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"workouts",owner,id)
            if row["finished_at"] is not None or row["revision"]!=revision:
                return {"conflict":True,"draft":self._card(row,generation)}
            db.execute("update workouts set payload=?,revision=revision+1 where owner=? and id=?",(dump(session.model_dump(mode="json")),owner,str(id)))
            return {"conflict":False,"draft":self._card(self._fetch(db,"workouts",owner,id),generation)}

    def patch_set(self,owner,draft_id,exercise_id,index,changes,expected,generation):
        owner=self._owner(owner)
        patch=changes.model_dump(mode="json",exclude_unset=True)
        if not patch or ("done" in patch and patch["done"] is None):
            raise ValueError("Provide at least one valid set field.")
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"workouts",owner,draft_id)
            if row["finished_at"] is not None:raise ValueError("Workout already completed.")
            if row["revision"]!=expected:return {"conflict":True,"draft":self._card(row,generation)}
            session=json.loads(row["payload"])
            exercise=next((e for e in session["exercises"] if e["id"]==str(exercise_id)),None)
            if exercise is None or index>=len(exercise["sets"]):raise ValueError("Exercise or set not found.")
            exercise["sets"][index]=SessionSet.model_validate({**exercise["sets"][index],**patch}).model_dump(mode="json")
            validated=WorkoutSessionPayload.model_validate(session)
            db.execute("update workouts set payload=?,revision=revision+1 where owner=? and id=?",
                (dump(validated.model_dump(mode="json")),owner,str(draft_id)))
            return {"conflict":False,"draft":self._card(self._fetch(db,"workouts",owner,draft_id),generation)}

    def discard(self,owner,id,revision,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"workouts",owner,id);self._check(row,revision)
            if row["finished_at"] is not None:raise ValueError("Use saved-workout deletion instead.")
            db.execute("delete from workouts where owner=? and id=?",(owner,str(id)))
            return {"generation":generation,"id":str(id)}

    def finish(self,owner,id,revision,ended,session,generation):
        owner=self._owner(owner)
        if not session.exercises:raise ValueError("Add at least one exercise before finishing.")
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"workouts",owner,id)
            if row["finished_at"] is None:
                if row["revision"]!=revision:return {"conflict":True,"draft":self._card(row,generation)}
                if ended<datetime.fromisoformat(row["started_at"]):raise ValueError("Workout end must not precede start.")
                db.execute("update workouts set payload=?,finished_at=?,revision=revision+1 where owner=? and id=?",
                           (dump(session.model_dump(mode="json")),ended.isoformat(),owner,str(id)))
                row=self._fetch(db,"workouts",owner,id)
            return {"generation":generation,"id":row["id"],"payload":json.loads(row["payload"]),"finished_at":row["finished_at"],"revision":row["revision"]}

    def history(self,owner,limit,offset):
        owner=self._owner(owner)
        with self.tx() as db:
            rows=db.execute("select * from workouts where owner=? and finished_at is not null order by finished_at desc,id limit ? offset ?",(owner,limit+1,offset)).fetchall()
            return {"generation":self._generation(db,owner),"records":[{"id":r["id"],"title":json.loads(r["payload"])["title"],"finished_at":r["finished_at"],"revision":r["revision"]} for r in rows[:limit]],
                    "next_offset":offset+limit if len(rows)>limit else None}

    def saved(self,owner,id):
        owner=self._owner(owner)
        with self.tx() as db:
            row=self._fetch(db,"workouts",owner,id)
            if row["finished_at"] is None:raise ValueError("Workout is not saved.")
            return self._card(row,self._generation(db,owner))

    def update_saved(self,owner,id,revision,session,generation):
        owner=self._owner(owner)
        if not session.exercises:raise ValueError("At least one exercise is required.")
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"workouts",owner,id);self._check(row,revision)
            if row["finished_at"] is None:raise ValueError("Workout is not saved.")
            db.execute("update workouts set payload=?,revision=revision+1 where owner=? and id=?",(dump(session.model_dump(mode="json")),owner,str(id)))
            return {"generation":generation,"id":str(id),"payload":session.model_dump(mode="json"),"revision":revision+1}

    def delete_saved(self,owner,id,revision,generation):
        owner=self._owner(owner)
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            row=self._fetch(db,"workouts",owner,id);self._check(row,revision)
            if row["finished_at"] is None:raise ValueError("Workout is not saved.")
            db.execute("delete from workouts where owner=? and id=?",(owner,str(id)))
            return {"generation":generation,"deleted":True,"workout_id":str(id)}

    def clear_account(self,owner,confirmed,generation):
        owner=self._owner(owner)
        if not confirmed:raise ValueError("Explicit confirmation is required.")
        with self.tx() as db:
            self._check_generation(db,owner,generation)
            plans=db.execute("delete from plans where owner=?",(owner,)).rowcount
            workouts=db.execute("delete from workouts where owner=?",(owner,)).rowcount
            db.execute("delete from deleted_plan_ids where owner=?",(owner,))
            db.execute("delete from plan_intents where owner=?",(owner,))
            db.execute("insert into account_generations(owner,generation) values(?,?) on conflict(owner) do update set generation=excluded.generation",(owner,generation+1))
            return {"deleted_plans":plans,"deleted_workouts_and_drafts":workouts,"generation":generation+1}
