from flask import Flask, render_template, request, redirect, url_for, send_file
from flask_sqlalchemy import SQLAlchemy
from datetime import datetime
import pandas as pd
import os

app = Flask(__name__)
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///transport.db'
db = SQLAlchemy(app)

class VehicleRecord(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    date = db.Column(db.Date, nullable=False)
    start_km = db.Column(db.Float, nullable=False)
    close_km = db.Column(db.Float, nullable=False)
    start_time = db.Column(db.Time, nullable=False)
    closing_time = db.Column(db.Time, nullable=False)
    customer_name = db.Column(db.String(100), nullable=False)
    driver_name = db.Column(db.String(100), nullable=False)

with app.app_context():
    db.create_all()

@app.route('/')
def index():
    records = VehicleRecord.query.order_by(VehicleRecord.date.desc()).all()
    return render_template('index.html', records=records)

@app.route('/add', methods=['POST'])
def add_record():
    date = datetime.strptime(request.form['date'], '%Y-%m-%d').date()
    start_time = datetime.strptime(request.form['start_time'], '%H:%M').time()
    closing_time = datetime.strptime(request.form['closing_time'], '%H:%M').time()
    
    record = VehicleRecord(
        date=date,
        start_km=float(request.form['start_km']),
        close_km=float(request.form['close_km']),
        start_time=start_time,
        closing_time=closing_time,
        customer_name=request.form['customer_name'],
        driver_name=request.form['driver_name']
    )
    
    db.session.add(record)
    db.session.commit()
    return redirect(url_for('index'))

@app.route('/export/<format>')
def export(format):
    records = VehicleRecord.query.all()
    data = []
    for record in records:
        data.append({
            'Date': record.date,
            'Start KM': record.start_km,
            'Close KM': record.close_km,
            'Start Time': record.start_time,
            'Closing Time': record.closing_time,
            'Customer Name': record.customer_name,
            'Driver Name': record.driver_name
        })
    
    df = pd.DataFrame(data)
    if format == 'csv':
        output_file = 'vehicle_records.csv'
        df.to_csv(output_file, index=False)
    else:
        output_file = 'vehicle_records.xlsx'
        df.to_excel(output_file, index=False)
    
    return send_file(output_file, as_attachment=True)

if __name__ == '__main__':
    app.run(debug=True)
